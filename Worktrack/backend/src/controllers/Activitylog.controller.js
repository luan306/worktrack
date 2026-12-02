const db    = require('../config/db');
const cache = require('../config/cache');
const trash = require('../services/activityLogTrash');
const { logActivity } = require('../services/activityLogService');

// GET /activity-logs — quyền admin/manager được chặn ở route
exports.list = async (req, res) => {
  try {
    const { page = 1, limit = 30, action_type, entity_type, actor_id, from, to } = req.query;
    const q = String(req.query.q || '').trim().slice(0, 100);
    const p = Math.max(1, +page || 1);
    const l = Math.min(100, Math.max(1, +limit || 30));
    const offset = (p - 1) * l;

    let where = 'WHERE 1=1';
    const params = [];
    if (action_type) { where += ' AND al.action_type=?'; params.push(action_type); }
    if (entity_type) { where += ' AND al.entity_type=?'; params.push(entity_type); }
    if (actor_id)    { where += ' AND al.actor_id=?';    params.push(actor_id); }
    if (from)        { where += ' AND al.created_at>=?'; params.push(`${from} 00:00:00`); }
    if (to)          { where += ' AND al.created_at<=?'; params.push(`${to} 23:59:59`); }
    // 🔍 Tìm theo tên công việc / nội dung: mô tả của mọi dòng log đều ghi tên CV (vd: CV #12 "Sửa máy A").
    // Gõ số ("12" hoặc "#12") → tìm thêm theo mã CV.
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
      const num = /^#?(\d+)$/.exec(q)?.[1];
      where += num ? ' AND (al.description LIKE ? OR (al.entity_type=\'request\' AND al.entity_id=?))' : ' AND al.description LIKE ?';
      params.push(like, ...(num ? [+num] : []));
    }

    // COUNT(*) trên bảng log hàng triệu dòng tốn thời gian
    const [cnt, [rows]] = await Promise.all([
      cache.wrap('al:count:' + JSON.stringify(params) + where, 30000,
        async () => (await db.query(`SELECT COUNT(*) as cnt FROM activity_logs al ${where}`, params))[0][0].cnt),
      // "Deferred join": tìm 30 id của trang trước (chỉ đọc index thời gian, rất nhẹ) rồi mới lấy đủ cột của đúng 30 dòng đó.
      // Trước đây trang sâu (vd trang 500 / 500.000 dòng) MySQL bỏ index → đọc + sắp xếp cả bảng (~1s).
      db.query(
        `SELECT al.*, u.full_name as actor_name, u.avatar_color as actor_color
         FROM (SELECT al.id FROM activity_logs al ${where} ORDER BY al.created_at DESC, al.id DESC LIMIT ? OFFSET ?) pick
         JOIN activity_logs al ON al.id = pick.id
         LEFT JOIN users u ON u.id=al.actor_id
         ORDER BY al.created_at DESC, al.id DESC`,
        [...params, l, offset]),
    ]);

    res.json({ success: true, data: { items: rows, total: cnt, page: p, limit: l, totalPages: Math.ceil(cnt / l) || 1 } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /activity-logs/action-types
exports.listActionTypes = async (req, res) => {
  try {
    const cKey = 'activitylog:action-types';
    let types = cache.get(cKey);
    if (!types) {
      const [rows] = await db.query('SELECT DISTINCT action_type FROM activity_logs ORDER BY action_type');
      types = rows.map(r => r.action_type);
      cache.set(cKey, types, 5 * 60 * 1000); // 5 phút
    }
    res.json({ success: true, data: types });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── 🗑 Xóa lịch sử của 1 người (có sao lưu, khôi phục được) — CHỈ Admin (chặn ở route) ──
const dateOk = (d) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d);
async function targetOf(req, res) {
  const actorId = +(req.body?.actor_id ?? req.query.actor_id);
  const { from, to } = { ...req.query, ...req.body };
  if (!actorId) { res.status(400).json({ success: false, message: 'Chọn người cần xóa lịch sử' }); return null; }
  if (!dateOk(from) || !dateOk(to)) { res.status(400).json({ success: false, message: 'Ngày không hợp lệ' }); return null; }
  const [[u]] = await db.query('SELECT id, full_name, username FROM users WHERE id=?', [actorId]);
  return { actorId, from: from || null, to: to || null, name: u ? u.full_name || u.username : `#${actorId}` };
}
const clearLogCache = () => { cache.clear('al:'); cache.del?.('activitylog:action-types'); };

// GET /admin/activity-logs/purge-preview?actor_id&from&to → sẽ xóa bao nhiêu mục
exports.purgePreview = async (req, res) => {
  try {
    const t = await targetOf(req, res); if (!t) return;
    res.json({ success: true, data: { ...(await trash.preview(t)), name: t.name } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /admin/activity-logs/purge { actor_id, from?, to?, reason }
exports.purge = async (req, res) => {
  try {
    const t = await targetOf(req, res); if (!t) return;
    const reason = String(req.body.reason || '').trim();
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Nhập lý do (ít nhất 5 ký tự)' });
    const r = await trash.purge({ ...t, targetName: t.name, reason, byUserId: req.user.id });
    if (!r.count) return res.status(400).json({ success: false, message: 'Không có mục nào để xóa' });
    clearLogCache();
    const range = t.from || t.to ? ` (từ ${t.from || '…'} đến ${t.to || '…'})` : '';
    await logActivity({
      actorId: req.user.id, actionType: 'activity_log_purged', entityType: 'user', entityId: t.actorId,
      description: `${req.user.full_name || req.user.username} đã xóa ${r.count} mục lịch sử của ${t.name}${range} — lý do: ${reason}. Có bản sao lưu #${r.batchId}, khôi phục được.`,
      metadata: { batch_id: r.batchId, count: r.count, from: t.from, to: t.to, reason },
    });
    res.json({ success: true, data: r });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /admin/activity-logs/deletions — các lần đã xóa (bản sao lưu)
exports.deletions = async (req, res) => {
  try { res.json({ success: true, data: await trash.list() }); }
  catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /admin/activity-logs/deletions/:id/restore
exports.restore = async (req, res) => {
  try {
    const r = await trash.restore(+req.params.id, req.user.id);
    if (r.error) return res.status(r.error).json({ success: false, message: r.message });
    clearLogCache();
    await logActivity({
      actorId: req.user.id, actionType: 'activity_log_restored', entityType: 'user', entityId: r.batch.target_user_id,
      description: `${req.user.full_name || req.user.username} đã khôi phục ${r.count} mục lịch sử của ${r.batch.target_name} (bản sao lưu #${r.batch.id})`,
      metadata: { batch_id: r.batch.id, count: r.count },
    });
    res.json({ success: true, data: { count: r.count } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /admin/activity-logs/purge-rows { ids: [..], reason } — xóa từng dòng (nút 🗑 trên dòng), có sao lưu
exports.purgeRows = async (req, res) => {
  try {
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
    if (!ids.length) return res.status(400).json({ success: false, message: 'Chọn dòng cần xóa' });
    const reason = String(req.body.reason || '').trim();
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Nhập lý do (ít nhất 5 ký tự)' });
    const [rows] = await db.query(
      `SELECT al.id, al.actor_id, al.action_type, al.description, u.full_name, u.username
         FROM activity_logs al LEFT JOIN users u ON u.id = al.actor_id WHERE al.id IN (?)`, [ids]);
    if (rows.some((r) => trash.KEEP_TYPES.includes(r.action_type)))
      return res.status(400).json({ success: false, message: 'Không xóa được dòng ghi việc xóa / khôi phục lịch sử (giữ dấu vết kiểm tra)' });
    if (!rows.length) return res.status(404).json({ success: false, message: 'Dòng này không còn (có thể đã bị xóa)' });
    const actors = [...new Set(rows.map((r) => r.actor_id))];
    const one = actors.length === 1 ? rows[0] : null;
    const targetName = one ? one.full_name || one.username || `#${one.actor_id}` : `${actors.length} người`;
    const note = rows.length === 1 ? rows[0].description : `${rows.length} dòng`;
    const r = await trash.purge({ ids: rows.map((x) => x.id), actorId: one?.actor_id, targetName, reason, note, byUserId: req.user.id });
    if (!r.count) return res.status(400).json({ success: false, message: 'Không có dòng nào để xóa' });
    clearLogCache();
    await logActivity({
      actorId: req.user.id, actionType: 'activity_log_purged', entityType: 'user', entityId: one?.actor_id ?? null,
      description: `${req.user.full_name || req.user.username} đã xóa ${r.count} dòng lịch sử của ${targetName}${rows.length === 1 ? `: "${String(rows[0].description).slice(0, 120)}"` : ''} — lý do: ${reason}. Có bản sao lưu #${r.batchId}, khôi phục được.`,
      metadata: { batch_id: r.batchId, count: r.count, ids: rows.map((x) => x.id), reason },
    });
    res.json({ success: true, data: r });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── 🔕 Chế độ ghi nhật ký theo từng người (chỉ Admin) ──
const logModes = require('../config/logModes');
// GET /admin/log-modes — những người đang KHÔNG ghi bình thường
exports.getLogModes = async (req, res) => {
  try { res.json({ success: true, data: { items: await logModes.list(), modes: logModes.MODES.map((m) => ({ value: m, label: logModes.MODE_LABEL[m] })) } }); }
  catch (e) { res.status(500).json({ success: false, message: e.message }); }
};
// PUT /admin/log-modes { user_id, mode, reason }
exports.setLogMode = async (req, res) => {
  try {
    const userId = +req.body.user_id, mode = String(req.body.mode || '');
    const reason = String(req.body.reason || '').trim();
    if (!userId) return res.status(400).json({ success: false, message: 'Chọn người' });
    if (!logModes.MODES.includes(mode)) return res.status(400).json({ success: false, message: 'Chế độ không hợp lệ' });
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Nhập lý do (ít nhất 5 ký tự)' });
    const [[u]] = await db.query('SELECT id, full_name, username FROM users WHERE id=?', [userId]);
    if (!u) return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
    const before = logModes.modeOf(userId);
    if (before === mode) return res.json({ success: true, data: await logModes.list() });
    await logModes.set(userId, mode, reason, req.user.id);
    await logActivity({ // luôn ghi đầy đủ (kể cả khi người đổi đang tắt ghi) — biết ai tắt nhật ký của ai
      actorId: req.user.id, actionType: 'log_mode_changed', entityType: 'user', entityId: userId,
      description: `${req.user.full_name || req.user.username} đã đổi chế độ ghi nhật ký của ${u.full_name || u.username}: ${logModes.MODE_LABEL[before]} → ${logModes.MODE_LABEL[mode]} — lý do: ${reason}`,
      metadata: { user_id: userId, before, after: mode, reason },
    });
    clearLogCache();
    res.json({ success: true, data: await logModes.list() });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};
