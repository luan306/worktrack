// Chế độ ghi Nhật ký hoạt động theo TỪNG NGƯỜI (Admin chỉnh ở trang Nhật ký → 🔕 Chế độ ghi):
//   normal : ghi đầy đủ như bình thường (mặc định — không lưu dòng nào)
//   brief  : ghi TÓM TẮT — ai, lúc nào, loại việc, CV nào (mã + tên CV); BỎ mô tả chi tiết + dữ liệu kèm theo
//   off    : KHÔNG ghi gì của người đó
// Áp dụng ở 1 chỗ duy nhất: services/activityLogService.js (mọi chỗ ghi log đều đi qua đó).
// Chỉ ảnh hưởng các việc làm TỪ LÚC đổi chế độ; dòng đã ghi trước đó giữ nguyên.
// Riêng dòng "đổi chế độ ghi nhật ký" luôn được ghi đầy đủ (biết ai đã tắt nhật ký của ai, khi nào).
const db = require('./db');

const MODES = ['normal', 'brief', 'off'];
const MODE_LABEL = { normal: 'Ghi bình thường', brief: 'Ghi tóm tắt (không chi tiết)', off: 'Tắt ghi' };
const ALWAYS_FULL = new Set(['log_mode_changed']);

let modes = new Map(); // userId → 'brief' | 'off'
let ready = false;

async function reload() {
  const [rows] = await db.query('SELECT user_id, mode FROM user_log_modes');
  modes = new Map(rows.filter((r) => MODES.includes(r.mode) && r.mode !== 'normal').map((r) => [+r.user_id, r.mode]));
  ready = true;
}
async function init() {
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS user_log_modes (
        user_id INT NOT NULL PRIMARY KEY, mode VARCHAR(10) NOT NULL, reason TEXT NULL,
        updated_by INT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_log_mode_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await reload();
  } catch (e) { console.error('[log-modes] lỗi khởi tạo (ghi bình thường cho mọi người):', e.message); }
}
// Dự phòng: nạp lại mỗi phút (nếu sau này chạy nhiều backend cùng lúc)
// Nạp lại mỗi phút; lúc khởi động lỗi (MySQL chưa sẵn sàng…) thì thử khởi tạo lại — không kẹt ở quyền mặc định mãi
setInterval(() => { (ready ? reload() : init()).catch(() => {}); }, 60 * 1000).unref();

const modeOf = (userId) => (userId ? modes.get(+userId) || 'normal' : 'normal');

const ENTITY = { request: 'CV', user: 'Tài khoản', group: 'Nhóm', setting: 'Cài đặt', worklog: 'Công việc hằng ngày', daily: 'Công việc hằng ngày' };
// Tên CV cho dòng tóm tắt: tra bảng CV (chính xác, kể cả tên có dấu ngoặc kép — chỉ chạy cho người đang ghi tóm tắt);
// CV vừa bị xóa (không còn trong bảng) → lấy từ mô tả gốc dạng … CV #12 "Tên CV" …; không có nữa thì chỉ ghi mã
async function requestTitle(entry) {
  try {
    const [[r]] = await db.query('SELECT title FROM request_tasks WHERE id=?', [entry.entityId]);
    if (r?.title) return r.title;
  } catch { /* lỗi đọc → thử lấy từ mô tả */ }
  // tên có thể chứa dấu " → dừng ở dấu " nằm ngay trước phần sau của câu: ' (…', ':', ' — ', ';' hoặc hết câu
  return new RegExp(`#${entry.entityId}\\s+"(.*?)"(?=\\s*(?:\\(|:|—|;|$))`).exec(entry.description || '')?.[1] || null;
}
const short = (t) => (t.length > 120 ? t.slice(0, 120) + '…' : t);

// Áp chế độ cho 1 dòng log: null = bỏ (không ghi) · trả về dòng (có thể đã rút gọn)
async function apply(entry) {
  if (ALWAYS_FULL.has(entry.actionType)) return entry;
  const m = modeOf(entry.actorId);
  if (m === 'off') return null;
  if (m === 'brief') {
    const what = ENTITY[entry.entityType] || entry.entityType || '';
    const title = entry.entityType === 'request' && entry.entityId ? await requestTitle(entry) : null;
    return { ...entry, metadata: null,
      description: `(ghi tóm tắt) ${what}${entry.entityId ? ` #${entry.entityId}` : ''}${title ? ` "${short(title)}"` : ''}`.trim() };
  }
  return entry;
}

async function list() {
  const [rows] = await db.query(
    `SELECT m.user_id, m.mode, m.reason, m.updated_at, u.full_name, u.username, u.role, b.full_name AS updated_by_name
       FROM user_log_modes m JOIN users u ON u.id = m.user_id LEFT JOIN users b ON b.id = m.updated_by
      ORDER BY m.updated_at DESC`);
  return rows;
}
async function set(userId, mode, reason, byUserId) {
  if (mode === 'normal') await db.query('DELETE FROM user_log_modes WHERE user_id=?', [userId]);
  else await db.query(
    `INSERT INTO user_log_modes (user_id, mode, reason, updated_by) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE mode=VALUES(mode), reason=VALUES(reason), updated_by=VALUES(updated_by)`, [userId, mode, reason, byUserId]);
  await reload();
}

module.exports = { MODES, MODE_LABEL, init, reload, modeOf, apply, list, set };
