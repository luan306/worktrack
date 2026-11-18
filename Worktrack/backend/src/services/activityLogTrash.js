// 🗑 Xóa lịch sử (Nhật ký hoạt động) của 1 người — KHÔNG xóa hẳn: chuyển sang bảng sao lưu để khôi phục được.
//
//   activity_log_deletions : mỗi lần xóa = 1 dòng (xóa của ai, khoảng ngày, bao nhiêu mục, ai xóa, lý do, đã khôi phục chưa)
//   activity_logs_trash    : bản sao NGUYÊN VẸN các dòng đã xóa (giữ id + thời gian gốc) + batch_id = lần xóa
//
// 2 kiểu xóa: theo NGƯỜI (mọi dòng của 1 người, trong khoảng ngày) · theo DÒNG (bấm 🗑 ở từng dòng).
// Khôi phục = chép trả về activity_logs đúng id cũ → hiện lại đúng chỗ cũ trong danh sách (sắp theo thời gian).
// Chính các dòng ghi "đã xóa / đã khôi phục lịch sử" thì không bao giờ bị xóa (giữ dấu vết kiểm tra).
const db = require('../config/db');

const KEEP_TYPES = ['activity_log_purged', 'activity_log_restored'];

let ready = null;
function ensureTables() {
  ready ||= (async () => {
    await db.query(`CREATE TABLE IF NOT EXISTS activity_log_deletions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        target_user_id INT NULL, target_name VARCHAR(255) NULL,
        date_from DATE NULL, date_to DATE NULL,
        row_count INT NOT NULL DEFAULT 0, reason TEXT NULL,
        deleted_by INT NOT NULL, deleted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        restored_by INT NULL, restored_at DATETIME NULL,
        KEY idx_deleted_at (deleted_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    // cùng cấu trúc bảng gốc (LIKE) + cột batch_id
    await db.query('CREATE TABLE IF NOT EXISTS activity_logs_trash LIKE activity_logs');
    const [cols] = await db.query("SHOW COLUMNS FROM activity_logs_trash LIKE 'batch_id'");
    if (!cols.length) await db.query('ALTER TABLE activity_logs_trash ADD COLUMN batch_id INT NOT NULL DEFAULT 0, ADD KEY idx_batch (batch_id)');
    // ghi chú của lần xóa (xóa theo dòng: nội dung dòng bị xóa) — thêm sau, bảng cũ thì bổ sung cột
    const [note] = await db.query("SHOW COLUMNS FROM activity_log_deletions LIKE 'note'");
    if (!note.length) await db.query('ALTER TABLE activity_log_deletions ADD COLUMN note VARCHAR(500) NULL');
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

// Cột chung của 2 bảng (nếu sau này bảng gốc thêm cột, vẫn chép đúng phần giống nhau)
async function commonColumns(conn) {
  const [[a], [b]] = await Promise.all([conn.query('SHOW COLUMNS FROM activity_logs'), conn.query('SHOW COLUMNS FROM activity_logs_trash')]);
  const inTrash = new Set(b.map((c) => c.Field));
  return a.map((c) => c.Field).filter((f) => inTrash.has(f)).map((f) => `\`${f}\``).join(', ');
}

// Điều kiện chọn dòng cần xóa: theo danh sách mã dòng, HOẶC của 1 người trong khoảng ngày (nếu có);
// luôn trừ dòng ghi việc xóa / khôi phục
function whereOf({ ids, actorId, from, to }) {
  if (ids?.length) return { where: 'id IN (?) AND action_type NOT IN (?)', params: [ids, KEEP_TYPES] };
  let where = 'actor_id=? AND action_type NOT IN (?)';
  const params = [actorId, KEEP_TYPES];
  if (from) { where += ' AND created_at>=?'; params.push(`${from} 00:00:00`); }
  if (to)   { where += ' AND created_at<=?'; params.push(`${to} 23:59:59`); }
  return { where, params };
}

async function preview(f) {
  await ensureTables();
  const { where, params } = whereOf(f);
  const [[r]] = await db.query(`SELECT COUNT(*) n, MIN(created_at) first, MAX(created_at) last FROM activity_logs WHERE ${where}`, params);
  return { count: r.n, first: r.first, last: r.last };
}

// Chuyển sang bảng sao lưu trong 1 giao dịch: lỗi giữa chừng → không mất dòng nào
async function purge({ ids, actorId, targetName, from, to, reason, note, byUserId }) {
  await ensureTables();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const cols = await commonColumns(conn);
    const { where, params } = whereOf({ ids, actorId, from, to });
    const [b] = await conn.query(
      'INSERT INTO activity_log_deletions (target_user_id, target_name, date_from, date_to, reason, note, deleted_by) VALUES (?,?,?,?,?,?,?)',
      [actorId || null, targetName, ids?.length ? null : from || null, ids?.length ? null : to || null, reason, note ? String(note).slice(0, 500) : null, byUserId]);
    const batchId = b.insertId;
    const [ins] = await conn.query(`INSERT INTO activity_logs_trash (${cols}, batch_id) SELECT ${cols}, ? FROM activity_logs WHERE ${where}`, [batchId, ...params]);
    if (!ins.affectedRows) { await conn.rollback(); return { batchId: null, count: 0 }; } // không có gì → không ghi lần xóa rỗng
    await conn.query('DELETE l FROM activity_logs l JOIN activity_logs_trash t ON t.id = l.id AND t.batch_id = ?', [batchId]);
    await conn.query('UPDATE activity_log_deletions SET row_count=? WHERE id=?', [ins.affectedRows, batchId]);
    await conn.commit();
    return { batchId, count: ins.affectedRows };
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

async function list() {
  await ensureTables();
  const [rows] = await db.query(
    `SELECT d.*, u.full_name AS deleted_by_name, r.full_name AS restored_by_name
       FROM activity_log_deletions d
       LEFT JOIN users u ON u.id = d.deleted_by
       LEFT JOIN users r ON r.id = d.restored_by
      ORDER BY d.id DESC LIMIT 200`);
  return rows;
}

async function restore(batchId, byUserId) {
  await ensureTables();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[b]] = await conn.query('SELECT * FROM activity_log_deletions WHERE id=? FOR UPDATE', [batchId]);
    if (!b) { await conn.rollback(); return { error: 404, message: 'Không tìm thấy lần xóa này' }; }
    if (b.restored_at) { await conn.rollback(); return { error: 409, message: 'Lần xóa này đã được khôi phục rồi' }; }
    const cols = await commonColumns(conn);
    // IGNORE: phòng trường hợp hiếm 1 id đã có lại trong bảng gốc → bỏ qua dòng đó, không làm hỏng cả lần khôi phục
    const [ins] = await conn.query(`INSERT IGNORE INTO activity_logs (${cols}) SELECT ${cols} FROM activity_logs_trash WHERE batch_id=?`, [batchId]);
    await conn.query('DELETE FROM activity_logs_trash WHERE batch_id=?', [batchId]);
    await conn.query('UPDATE activity_log_deletions SET restored_by=?, restored_at=NOW() WHERE id=?', [byUserId, batchId]);
    await conn.commit();
    return { batch: b, count: ins.affectedRows };
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

module.exports = { preview, purge, list, restore, KEEP_TYPES };
