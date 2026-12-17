const { hasPerm } = require('../config/permissions');
const taskRooms = require('../realtime/taskRooms');
const access = require('../config/access'); // phân quyền theo hành động — chưa chỉnh thì như cũ
const workflow = require('../config/workflow'); // quy trình CV yêu cầu (🔀 Quy trình)
const db   = require('../config/db');
const cache = require('../config/cache');
const { sendCachedJson } = require('../utils/cachedJson');
const path = require('path');
const fs   = require('fs');
const {
  logActivity, diffFields, fmtText, fmtDateTime, fmtScore, STATUS_LABEL, PRIORITY_LABEL,
} = require('../services/activityLogService');
const { notify, notifyMany } = require('../services/notificationService');
const { localDate } = require('../utils/date');

// Danh sách cột của 1 bảng — cache trong bộ nhớ vì schema không đổi khi server đang chạy
const columnCache = {};
async function getColumns(table) {
  if (!columnCache[table]) {
    const [cols] = await db.query(`SHOW COLUMNS FROM \`${table}\``);
    columnCache[table] = new Set(cols.map(c => c.Field));
  }
  return columnCache[table];
}

// Báo realtime cho mọi người rằng danh sách CV đã đổi
function broadcastRequests(req, payload) {
  cache.clear('req:');
  cache.clear('dash:'); // điểm YC trên Dashboard phụ thuộc trạng thái/điểm CV
  req.app.get('io')?.emit('requests:updated', payload);
}

// 🔔 Admin nhận thông báo về MỌI thao tác giao việc / chỉnh sửa CV
function notifyAdmins(req, { taskId, title, action, skip = [], withManagers = false, ...extra }) {
  (async () => {
    const [admins] = await db.query('SELECT id FROM users WHERE role IN (?) AND is_active=1', [withManagers ? ['admin', 'manager'] : ['admin']]);
    const skipSet = new Set([...skip].map(Number));
    const ids = admins.map(a => a.id).filter(id => !skipSet.has(id));
    if (!ids.length) return;
    await notifyMany(req.app.get('io'), ids, {
      actorId: req.user.id, type: 'request_activity', entityId: taskId,
      payload: { title, action, actorName: req.user.full_name || req.user.username, ...extra },
    });
  })().catch(err => console.error('[notify admins]', err.message));
}

// Lịch sử thay đổi (audit log)

// "Nguyễn Văn A, Trần Thị B (hỗ trợ)" + mảng [{id,name,role}] cho metadata
async function getAssigneeInfo(taskId) {
  const [rows] = await db.query(
    `SELECT a.user_id AS id, u.full_name AS name, a.role FROM request_task_assignees a
       JOIN users u ON u.id=a.user_id WHERE a.task_id=? ORDER BY a.role, u.full_name`, [taskId]);
  return { list: rows, text: rows.map(r => r.name + (r.role === 'support' ? ' (hỗ trợ)' : '')).join(', ') };
}

const REQUEST_FIELDS = {
  title:        ['tiêu đề'],
  description:  ['mô tả'],
  priority:     ['độ ưu tiên', v => PRIORITY_LABEL[v] || fmtText(v)],
  deadline:     ['deadline', fmtDateTime],
  started_at:   ['giờ bắt đầu', fmtDateTime],
  completed_at: ['giờ hoàn thành', fmtDateTime],
  status:       ['trạng thái', v => STATUS_LABEL[v] || v],
};

async function logRequestUpdate(req, task, { id, status, statusChanged, score, scoreChanged, perPerson }) {
  const actorName = req.user.full_name || req.user.username;
  const where = `CV #${id} "${task.title}"`;
  const who = await getAssigneeInfo(id);
  // Chấm riêng từng người → ghi rõ "A: 8đ, B (hỗ trợ): 7đ" thay cho danh sách tên
  const forWhom = perPerson?.length
    ? ` — điểm từng người: ${perPerson.map(p => `${p.name}${p.role === 'support' ? ' (hỗ trợ)' : ''}: ${fmtScore(p.score)}`).join(', ')}`
    : who.text ? ` — cho ${who.text}` : '';
  const scoreDiff = scoreChanged && (fmtScore(task.score) !== fmtScore(score) || !!perPerson?.length);
  const b = req.body;

  // 1) Điểm: duyệt hoàn thành / chấm sơ bộ / sửa điểm — luôn ghi điểm cũ → mới
  let statusInScoreLog = false;
  if (statusChanged && status === 'done') {
    statusInScoreLog = true;
    await logActivity({
      actorId: req.user.id, actionType: 'request_completed', entityType: 'request', entityId: id,
      description: `${actorName} đã duyệt hoàn thành ${where} — điểm: ${scoreDiff ? `${fmtScore(task.score)} → ${fmtScore(score)}` : fmtScore(scoreChanged ? score : task.score)}${forWhom}`,
      metadata: { old_score: task.score, new_score: scoreChanged ? score : task.score, old_status: task.status, assignees: who.list, per_person: perPerson },
    });
  } else if (scoreDiff) {
    statusInScoreLog = statusChanged;
    const stage = statusChanged && status === 'reviewing' ? 'chấm điểm sơ bộ (gửi Manager duyệt)'
      : task.score == null ? 'chấm điểm' : 'SỬA điểm';
    await logActivity({
      actorId: req.user.id, actionType: 'request_scored', entityType: 'request', entityId: id,
      description: `${actorName} đã ${stage} ${where}: ${fmtScore(task.score)} → ${fmtScore(score)}${forWhom}`,
      metadata: { old_score: task.score, new_score: score, old_status: task.status, new_status: statusChanged ? status : undefined, assignees: who.list, per_person: perPerson },
    });
  }

  // 2) Các trường khác (và trạng thái nếu chưa nằm trong log điểm ở trên)
  const diff = diffFields(task, {
    title: b.title, description: b.description, priority: b.priority, deadline: b.deadline,
    started_at: b.started_at, completed_at: b.completed_at,
    status: statusChanged && !statusInScoreLog ? status : undefined,
  }, REQUEST_FIELDS);
  if (diff.text) {
    await logActivity({
      actorId: req.user.id, actionType: 'request_updated', entityType: 'request', entityId: id,
      description: `${actorName} đã sửa ${where}: ${diff.text}${forWhom}`,
      metadata: { changes: diff.changes, assignees: who.list },
    });
  }
}

// Gom creator + tất cả assignees của 1 task (để gửi thông báo status/comment)
// Leader của nhóm CV (người chấm điểm sơ bộ) — CV do Trợ lý Leader tạo thì Leader KHÔNG phải người tạo,
// nên phải báo riêng, nếu không CV nằm "Chờ chấm điểm" mà không ai biết. Không có nhóm / nhóm chưa có Leader → [].
async function groupLeaderIds(groupId) {
  if (!groupId) return [];
  const [[g]] = await db.query(
    'SELECT g.leader_id FROM `groups` g JOIN users u ON u.id=g.leader_id AND u.is_active=1 WHERE g.id=?', [groupId]);
  return g?.leader_id ? [g.leader_id] : [];
}

async function getRecipients(taskId, createdBy) {
  const [assignees] = await db.query('SELECT user_id FROM request_task_assignees WHERE task_id=?', [taskId]);
  const ids = assignees.map(a => a.user_id);
  if (createdBy) ids.push(createdBy);
  return ids;
}

// Auto-archive: CV "Hoàn thành" quá N ngày kể từ lúc Manager DUYỆT (done_at; CV cũ chưa có thì giờ nộp) → "Lưu trữ".
// N do Admin chỉnh ở Quản trị → ⚙️ Cài đặt ("Tự lưu trữ CV hoàn thành sau", mặc định 6 ngày).
// Trước đây đếm từ completed_at (lúc NỘP) → Manager duyệt chậm là CV bị lưu trữ gần như ngay sau khi duyệt.
const maxScore = () => require('../config/settings').num('request.max_score'); // trần điểm (Admin chỉnh)
const scoreOk = (v) => Number.isFinite(+v) && +v >= 0 && +v <= maxScore();
const scoreErr = () => `Điểm phải từ 0 đến ${maxScore()}`;
const archiveDays = () => require('../config/settings').num('request.archive_days');
const CANCELLED_KEEP_DAYS = 30; // CV đã hủy còn hiện trong danh sách mặc định bao nhiêu ngày
const ARCHIVE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // mỗi giờ (câu lệnh rất nhẹ)

// Cột done_at (giờ duyệt hoàn thành) — chỉ THÊM CỘT (để trống), KHÔNG ghi gì vào CV đang có.
//  • CV đã xong từ trước (done_at trống) → vẫn tính theo giờ nộp (completed_at) đúng như code cũ
//    → cập nhật code KHÔNG làm CV nào đổi trạng thái / dữ liệu.
//  • CV được duyệt SAU khi cập nhật → có done_at → tính từ lúc duyệt.
//  • Thêm cột thất bại (vd tài khoản MySQL không có quyền ALTER) → mọi thứ chạy y như code cũ, không lỗi.
let doneAtCol = null; // Promise<boolean>: bảng có cột done_at chưa
function hasDoneAt() {
  doneAtCol ||= (async () => {
    try {
      if ((await getColumns('request_tasks')).has('done_at')) return true;
      await db.query('ALTER TABLE request_tasks ADD COLUMN done_at DATETIME NULL AFTER completed_at');
      delete columnCache.request_tasks;
      console.log('[auto-archive] Đã thêm cột done_at (giờ duyệt) — CV cũ giữ nguyên, vẫn tính theo giờ nộp');
      return true;
    } catch (e) {
      console.error('[auto-archive] Không thêm được cột done_at — tiếp tục tính theo giờ nộp như cũ:', e.message);
      delete columnCache.request_tasks;
      return false;
    }
  })();
  return doneAtCol;
}
exports._hasDoneAt = hasDoneAt;

async function archiveOldCompletedTasks() {
  try {
    const since = (await hasDoneAt()) ? 'COALESCE(done_at, completed_at)' : 'completed_at';
    const days = archiveDays();
    const [r] = await db.query(
      `UPDATE request_tasks
          SET status='archived'
        WHERE status='done'
          AND ${since} IS NOT NULL
          AND ${since} < (NOW() - INTERVAL ? DAY)`,
      [days]
    );
    if (r.affectedRows) {
      cache.clear('req:');
      console.log(`[auto-archive] Đã lưu trữ ${r.affectedRows} CV hoàn thành quá ${days} ngày`);
    }
  } catch (e) {
    console.error('[auto-archive] lỗi:', e.message);
  }
}

archiveOldCompletedTasks(); // chạy ngay lúc load, không cần chờ tick đầu tiên
setInterval(archiveOldCompletedTasks, ARCHIVE_CHECK_INTERVAL_MS);

// Export để có thể gọi thủ công (vd. từ 1 route admin "chốt lưu trữ ngay") hoặc gọi trong test
exports._archiveOldCompletedTasks = archiveOldCompletedTasks;

// Cột KHÔNG trả trong danh sách: văn bản dài, danh sách không dùng (xem đầy đủ ở GET /requests/:id).
// 60.000 CV thử tải: trả cả mô tả → 26MB / 2,9s; bỏ đi + lấy người làm bằng 1 câu riêng → nhẹ & nhanh hơn nhiều.
const LIST_SKIP_COLS = new Set(['description', 'tools']);
exports.list = async (req, res) => {
  try {
    const { status, group_id, assigned_to, created_by, search, include_archived, page, limit } = req.query;
    // ?ids=1,2,3 — CẬP NHẬT TỪNG PHẦN: giao diện nhận "CV #x vừa đổi" → chỉ hỏi lại đúng các CV đó, CÙNG bộ lọc của trang;
    // CV nào còn thuộc danh sách thì trả về (để thay / thêm), không có trong kết quả = gỡ khỏi danh sách.
    // Mọi người hỏi cùng CV → cùng khóa cache → máy chủ chỉ chạy SQL 1 lần (cache bị xóa mỗi khi CV đổi).
    const ids = req.query.ids ? [...new Set(String(req.query.ids).split(',').map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 200) : null;
    if (req.query.ids && !ids.length) return res.json({ success: true, data: [] });
    // Cache ngắn + gộp request trùng
    const cKey = 'req:list:' + JSON.stringify([status, group_id, assigned_to, created_by, search, include_archived, page, limit, ids]);
    await sendCachedJson(req, res, cKey, 30000, async () => {
    // Lấy mọi cột trừ văn bản dài (đọc theo bảng thật → cột thêm sau này tự có trong danh sách)
    const cols = [...(await getColumns('request_tasks'))].filter(c => !LIST_SKIP_COLS.has(c)).map(c => `rt.\`${c}\``).join(', ');
    let sql = `
      SELECT ${cols}, u.full_name as creator_name, u.avatar_color as creator_color, g.name as group_name
      FROM request_tasks rt
      LEFT JOIN users u ON u.id=rt.created_by
      LEFT JOIN \`groups\` g ON g.id=rt.group_id
      WHERE 1=1
    `;
    const p = [];
    // Nhiều trạng thái trong 1 lần gọi: ?status=pending,assigned,in_progress
    if (status)      { sql += ' AND rt.status IN (?)'; p.push(String(status).split(',')); }
    // Không lọc status cụ thể → mặc định ẨN CV đã lưu trữ
    else if (!include_archived) {
      sql += ` AND (rt.status IN ('pending','assigned','in_progress','scoring','reviewing','done')
                    OR (rt.status='cancelled' AND rt.updated_at >= NOW() - INTERVAL ${CANCELLED_KEEP_DAYS} DAY))`;
    }
    if (group_id)    { sql += ' AND rt.group_id=?'; p.push(group_id); }
    if (created_by)  { sql += ' AND rt.created_by=?'; p.push(created_by); }
    if (search)      { sql += ' AND rt.title LIKE ?'; p.push(`%${search}%`); }
    if (assigned_to) { sql += ' AND EXISTS (SELECT 1 FROM request_task_assignees WHERE task_id=rt.id AND user_id=?)'; p.push(assigned_to); }
    if (ids)         { sql += ' AND rt.id IN (?)'; p.push(ids); }
    sql += ' ORDER BY rt.created_at DESC, rt.id DESC';

    // ⚠️ Phân trang — CHỈ áp dụng khi caller CHỦ ĐỘNG gửi page/limit
    if (page || limit) {
      const l  = Math.min(200, Math.max(1, +limit || 50));
      const pg = Math.max(1, +page || 1);
      sql += ' LIMIT ? OFFSET ?';
      p.push(l, (pg - 1) * l);
    }

    const [rows] = await db.query(sql, p);
    // Người làm: 1 câu theo danh sách id (trước đây GROUP_CONCAT rồi tách chuỗi theo ':' → tên có ':' / '|' bị tách sai)
    const byTask = new Map();
    for (let i = 0; i < rows.length; i += 5000) {
      const ids = rows.slice(i, i + 5000).map(r => r.id);
      const [as] = await db.query(
        `SELECT a.task_id, a.user_id, a.role, u.full_name, u.avatar_color
           FROM request_task_assignees a JOIN users u ON u.id=a.user_id
          WHERE a.task_id IN (?) ORDER BY a.task_id, a.id`, [ids]);
      for (const a of as) {
        if (!byTask.has(a.task_id)) byTask.set(a.task_id, []);
        byTask.get(a.task_id).push({ user_id: a.user_id, role: a.role, full_name: a.full_name, avatar_color: a.avatar_color || '' });
      }
    }
    return rows.map(r => ({ ...r, assignees: byTask.get(r.id) || [] }));
    });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

exports.getOne = async (req, res) => {
  try {
    const [[task]] = await db.query(
      `SELECT rt.*, u.full_name as creator_name, u.avatar_color as creator_color, u.role as creator_role, g.name as group_name
       FROM request_tasks rt LEFT JOIN users u ON u.id=rt.created_by
       LEFT JOIN \`groups\` g ON g.id=rt.group_id WHERE rt.id=?`, [req.params.id]
    );
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });

    const [[assignees], [files], [comments], [links]] = await Promise.all([
      db.query(
        `SELECT a.*, u.full_name, u.avatar_color FROM request_task_assignees a JOIN users u ON u.id=a.user_id WHERE a.task_id=?`,
        [req.params.id]),
      db.query('SELECT * FROM request_task_files WHERE task_id=?', [req.params.id]),
      db.query(
        `SELECT c.*, u.full_name, u.avatar_color FROM request_task_comments c JOIN users u ON u.id=c.user_id
         WHERE c.task_id=? ORDER BY c.created_at`, [req.params.id]),
      db.query(
        `SELECT l.id, l.url, l.title, l.added_by, l.created_at, u.full_name AS added_by_name
           FROM request_task_links l LEFT JOIN users u ON u.id=l.added_by WHERE l.task_id=? ORDER BY l.id`, [req.params.id]),
    ]);

    // nút Xóa: chỉ hiện khi API xóa thực sự cho phép (theo tab 🔐 Phân quyền)
    //  chưa chỉnh "Xóa CV" → hiện như cũ (chỉ người có quyền "Xóa CV" ở trang Phân quyền: Manager/Admin)
    const can_delete = (access.isTuned(req.user, 'req.delete') || hasPerm(req.user, 'req.delete')) && !(await deleteDenied(req.user, req.params.id, task));
    const can_recall = !recallDenied(task, assignees.some(x => x.user_id === req.user.id));
    res.json({ success: true, data: { ...task, assignees, files, comments, links, can_delete, can_recall } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// GET /requests/:id/activity — dòng thời gian
exports.getActivity = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT al.*, u.full_name as actor_name, u.avatar_color as actor_color
       FROM activity_logs al
       LEFT JOIN users u ON u.id=al.actor_id
       WHERE al.entity_type='request' AND al.entity_id=?
       ORDER BY al.created_at ASC`,
      [req.params.id]
    );
    res.json({ success: true, data: rows });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// Trợ lý Leader: các nhóm mình thuộc + thành viên (đang hoạt động) của các nhóm đó
async function assistantScope(userId) {
  const [rows] = await db.query(
    `SELECT gm.group_id, m.user_id FROM group_members gm
       JOIN \`groups\` g ON g.id=gm.group_id AND g.is_active=1
       JOIN group_members m ON m.group_id=gm.group_id
       JOIN users u ON u.id=m.user_id AND u.is_active=1
      WHERE gm.user_id=?`, [userId]);
  return { groups: new Set(rows.map(r => r.group_id)), members: new Set(rows.map(r => r.user_id)) };
}
const ASSISTANT_GROUP_ONLY = 'Trợ lý Leader chỉ giao được cho thành viên trong nhóm mình';
// Admin bật/tắt "người tạo CV được chọn chính / hỗ trợ" — tắt thì chỉ Admin còn chọn được
const canPickRole = (user) => user.role === 'admin' || require('../config/settings').on('request.assign_roles');
const multiMain = () => require('../config/settings').on('request.multi_main'); // nhiều người CHÍNH / CV
const PICK_ROLE_OFF = 'Admin đã tắt tính năng chọn người làm chính / hỗ trợ — vui lòng liên hệ Admin';

exports.create = async (req, res) => {
  try {
    const { title, description, priority='medium', deadline, assignees=[] } = req.body;
    let { group_id, score } = req.body;
    if (!title) return res.status(400).json({ success: false, message: 'title required' });

    // Trợ lý Leader: tạo CV thay Leader — chỉ cho nhóm mình, chỉ giao người trong nhóm
    if (req.user.role === 'assistant') {
      const scope = await assistantScope(req.user.id);
      if (!scope.groups.size) return res.status(403).json({ success: false, message: 'Bạn chưa thuộc nhóm nào nên chưa tạo được CV' });
      if (group_id && !scope.groups.has(+group_id)) return res.status(403).json({ success: false, message: 'Trợ lý Leader chỉ tạo được CV cho nhóm của mình' });
      if (!group_id) group_id = [...scope.groups][0];
      if (assignees.some(a => !scope.members.has(+a.user_id))) return res.status(403).json({ success: false, message: ASSISTANT_GROUP_ONLY });
    }
    // Điểm dự kiến: theo 🔐 Phân quyền "Nhập điểm dự kiến khi tạo CV" (chưa chỉnh → như cũ: mọi người trừ Trợ lý Leader)
    if (!(await access.decide('req.create_score', req.user, {}, req.user.role !== 'assistant'))) score = undefined;
    if (score !== undefined && score !== null && score !== '' && !scoreOk(score)) return res.status(400).json({ success: false, message: scoreErr() });

    const fields = ['title','description','priority','status','created_by','group_id','deadline'];
    const vals   = [title, description||null, priority,
                     assignees.length ? 'assigned' : 'pending',
                     req.user.id, group_id||null, toMySQL(deadline)];

    // Điểm dự kiến nhập lúc tạo — không bắt buộc, để trống nếu không cần
    if (score !== undefined && score !== null && score !== '') {
      fields.push('score'); vals.push(+score);
    }

    const [r] = await db.query(
      `INSERT INTO request_tasks (${fields.join(',')}) VALUES (${fields.map(()=>'?').join(',')})`,
      vals
    );
    const taskId = r.insertId;

    if (assignees.length) {
      // Luôn có ít nhất 1 người CHÍNH (không ai chính → người đầu tiên). Tắt chọn vai trò → chỉ người đầu tiên làm chính.
      // Cho phép nhiều người chính → giữ đúng vai trò đã chọn; không → chỉ giữ người "chính" đầu tiên
      const pick = canPickRole(req.user);
      const firstMain = pick ? Math.max(0, assignees.findIndex(a => (a.role || 'main') === 'main')) : 0;
      const isMain = (a, i) => i === firstMain || (pick && multiMain() && (a.role || 'main') === 'main');
      await db.query('INSERT IGNORE INTO request_task_assignees (task_id,user_id,role) VALUES ?',
        [assignees.map((a, i) => [taskId, a.user_id, isMain(a, i) ? 'main' : 'support'])]);
    }

    // Log system comment — ghi cả `message`
    const createdMsg = `CV được tạo bởi ${req.user.full_name || req.user.username}`;
    await db.query(
      'INSERT INTO request_task_comments (task_id,user_id,content,message,type) VALUES (?,?,?,?,?)',
      [taskId, req.user.id, createdMsg, createdMsg, 'system']
    ).catch(e => console.error('[system comment]', e.message));

    // 📝 Lịch sử thay đổi — tạo CV
    const who = await getAssigneeInfo(taskId);
    await logActivity({
      actorId: req.user.id, actionType: 'request_created', entityType: 'request', entityId: taskId,
      description: `${req.user.full_name || req.user.username} đã tạo CV #${taskId} "${title}"`
        + (score !== undefined && score !== null && score !== '' ? `, điểm dự kiến ${fmtScore(score)}` : '')
        + (deadline ? `, deadline ${fmtDateTime(deadline)}` : '')
        + (who.text ? ` — giao cho ${who.text}` : ''),
      metadata: { assignees: who.list, score: score ?? null, deadline: deadline || null },
    });

    // 🔔 Admin: CV mới (kèm danh sách người được giao)
    const [assigneeRows] = assignees.length
      ? await db.query('SELECT full_name FROM users WHERE id IN (?)', [assignees.map(a => a.user_id)])
      : [[]];
    notifyAdmins(req, { taskId, title, action: 'created', target: assigneeRows.map(u => u.full_name).join(', '),
      skip: assignees.map(a => a.user_id) });

    // 🔔 Thông báo cho những người được assign ngay lúc tạo (nếu có)
    if (assignees.length) {
      const io = req.app.get('io');
      await notifyMany(io, assignees.map(a => a.user_id), {
        actorId: req.user.id,
        type: 'request_assigned',
        entityId: taskId,
        payload: { title, actorName: req.user.full_name || req.user.username },
      });
    }

    // 📡 Realtime — báo cho MỌI người đang mở trang Requests biết có CV mới
    broadcastRequests(req, { taskId, action: 'created' });

    res.status(201).json({ success: true, data: { id: taskId } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// 'YYYY-MM-DDTHH:mm' (ô datetime-local) hay ISO → 'YYYY-MM-DD HH:MM:SS' theo GIỜ VIỆT NAM (không dùng toISOString = UTC)
const toMySQL = (d) => {
  if (!d) return null;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(d)) return (d.replace('T', ' ') + ':00').slice(0, 19);
  const x = new Date(d);
  if (isNaN(x)) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${localDate(x)} ${p(x.getHours())}:${p(x.getMinutes())}:${p(x.getSeconds())}`;
};

exports.update = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, priority, deadline, started_at, completed_at, hours_spent } = req.body;
    let { score, status } = req.body;
    const [[task]] = await db.query('SELECT * FROM request_tasks WHERE id=?', [id]);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });
    // 🔀 Quy trình CV yêu cầu (Quản trị → Quy trình): nút trên giao diện giữ nguyên, máy chủ chuyển đúng bước
    const reqFlow = workflow.req();
    if (status !== undefined && status !== task.status) status = workflow.reqNextStatus(task.status, status);

    // Theo trang Phân quyền: quyền Manager / Leader trong CV
    const isAdmin   = hasPerm(req.user, 'req.manager');
    const isLeaderRole = isAdmin || hasPerm(req.user, 'req.leader');
    const isCreator = task.created_by === req.user.id;
    // Trợ lý Leader tạo CV thay Leader: chỉ sửa thông tin CV, không có quyền chấm / duyệt / đổi trạng thái của người tạo
    const creatorPower = isCreator && req.user.role !== 'assistant';
    const [assignedRows] = await db.query('SELECT user_id FROM request_task_assignees WHERE task_id=?', [id]);
    const isAssignee = assignedRows.some(a => a.user_id === req.user.id);
    const statusChanged = status !== undefined && status !== task.status;
    const deny = (message) => res.status(403).json({ success: false, message });

    // Bộ phân quyền (Quản trị → 🔐 Phân quyền): Admin chưa chỉnh → đúng như cũ (giá trị thứ 4)
    const T = { task: { created_by: task.created_by, group_id: task.group_id, assignee_ids: assignedRows.map(a => a.user_id) } };
    const [canEditDone, canEditInfo, canStatus, canScoreT, canApprove] = await Promise.all([
      access.decide('req.edit_done', req.user, T, isAdmin),
      access.decide('req.edit_info', req.user, T, isCreator || isAdmin),
      access.decide('req.change_status', req.user, T, isLeaderRole || creatorPower),
      access.decide('req.score_prelim', req.user, T, isLeaderRole || creatorPower),
      access.decide('req.approve', req.user, T, isAdmin),
    ]);

    // Phân quyền ở SERVER — không dựa vào việc frontend ẩn nút, vì ai cũng có thể gọi thẳng API bằng token của mình
    if (!isLeaderRole && !isCreator && !isAssignee && !canEditInfo && !canStatus && !canScoreT && !canApprove && !canEditDone)
      return deny('Bạn không tham gia CV này');
    if (['done', 'archived'].includes(task.status) && !canEditDone)
      return deny('CV đã hoàn thành — chỉ Manager/Admin mới được chỉnh sửa');
    if ([title, description, priority, deadline, started_at].some(v => v !== undefined) && !canEditInfo)
      return deny('Chỉ người tạo CV hoặc Manager/Admin mới được sửa thông tin CV');
    if (completed_at !== undefined && !canStatus)
      return deny('Bạn không có quyền sửa thời gian hoàn thành');

    // Người thực hiện (không phải leader/người tạo) chỉ được đi đúng luồng
    if (statusChanged && !canStatus) {
      if (!isAssignee) return deny('Chỉ người thực hiện mới được đổi trạng thái CV');
      const FLOW = {
        in_progress: ['pending', 'assigned'],
        scoring:     ['assigned', 'in_progress'],
        reviewing:   ['assigned', 'in_progress'],
      };
      if (!FLOW[status]?.includes(task.status))
        return deny('Bạn không được chuyển CV sang trạng thái này');
      // Nộp hoàn thành phải bấm "Bắt đầu" trước (để có giờ bắt đầu → tính giờ công)
      if (['scoring', 'reviewing'].includes(status) && !task.started_at)
        return res.status(400).json({ success: false, message: 'CV chưa bắt đầu — bấm "Bắt đầu" trước rồi mới nộp hoàn thành' });
      if (status === 'reviewing' && reqFlow.prelim === 'auto') { // 'off': ai nộp cũng lên thẳng Manager
        const [[creator]] = await db.query('SELECT role FROM users WHERE id=?', [task.created_by]);
        if (!['admin', 'manager'].includes(creator?.role))
          return deny('CV này phải qua Leader chấm điểm trước');
      }
    }

    const fields = [];
    const vals   = [];
    if (title        !== undefined) { fields.push('title=?');        vals.push(title); }
    if (description  !== undefined) { fields.push('description=?');  vals.push(description); }
    if (priority     !== undefined) { fields.push('priority=?');     vals.push(priority); }
    // hours_spent optional - bỏ qua nếu cột chưa có if
    if (deadline     !== undefined) { fields.push('deadline=?');     vals.push(deadline?toMySQL(deadline):null); }
    if (started_at   !== undefined) { fields.push('started_at=?');   vals.push(started_at?toMySQL(started_at):null); }
    if (completed_at !== undefined) { fields.push('completed_at=?'); vals.push(completed_at?toMySQL(completed_at):null); }

    // Status transitions
    if (statusChanged) {
      // ⚠️ Lấy giờ từ NOW() của MySQL (giống claim()), KHÔNG dùng toISOString()
      const [[{ now }]] = await db.query("SELECT DATE_FORMAT(NOW(),'%Y-%m-%d %H:%i:%s') AS now");

      if (status === 'in_progress' && !task.started_at) {
        // Bắt đầu làm → set started_at
        fields.push('status=?'); vals.push('in_progress');
        fields.push('started_at=?'); vals.push(now);
      }
      else if (status === 'scoring') {
        // Assignee submit hoàn thành → chờ người tạo/leader chấm điểm sơ bộ
        fields.push('status=?'); vals.push('scoring');
        if (!task.completed_at) { fields.push('completed_at=?'); vals.push(now); }
      }
      else if (status === 'reviewing') {
        // Leader chấm điểm sơ bộ xong → gửi Manager duyệt lần cuối
        fields.push('status=?'); vals.push('reviewing');
        if (!task.completed_at) { fields.push('completed_at=?'); vals.push(now); }
      }
      else if (status === 'done') {
        // ⚠️ Duyệt hoàn thành lần cuối CHỈ dành cho Manager/Admin (hoặc người Admin cấp quyền "Duyệt hoàn thành")
        // Quy trình không có bước Manager duyệt: người chấm sơ bộ xong là Hoàn thành
        const prelimFinish = reqFlow.final === 'off' && task.status === 'scoring' && canScoreT;
        if (!canApprove && !prelimFinish) {
          return res.status(403).json({
            success: false,
            message: 'Chỉ Manager/Admin mới được duyệt hoàn thành CV. Vui lòng chờ Manager chấm điểm lần cuối.'
          });
        }
        // Manager duyệt → done + tính is_late
        fields.push('status=?'); vals.push('done');
        if (await hasDoneAt()) fields.push('done_at=NOW()'); // mốc tính ngày tự lưu trữ
        // Admin chuyển thẳng sang "done" (không qua nộp) → vẫn phải có giờ hoàn thành để Dashboard tính điểm
        if (!task.completed_at && completed_at === undefined) { fields.push('completed_at=?'); vals.push(now); }
        // đặt SAU completed_at / deadline: MySQL gán từ trái sang phải nên thấy giá trị vừa cập nhật
        fields.push('is_late = (deadline IS NOT NULL AND COALESCE(completed_at, NOW()) > deadline)');
      }
      else {
        fields.push('status=?'); vals.push(status);
      }
    }

    // rời khỏi Hoàn thành (vd Admin đổi trạng thái về Đang làm) → bỏ giờ duyệt cũ
    if (statusChanged && !['done', 'archived'].includes(status) && ['done', 'archived'].includes(task.status) && await hasDoneAt()) fields.push('done_at=NULL');

    // Chấm RIÊNG từng người: assignee_scores = [{ user_id, score }]
    let perPerson = null;
    if (Array.isArray(req.body.assignee_scores) && req.body.assignee_scores.length) {
      if (!canScoreT) return deny('Bạn không có quyền chấm điểm CV này');
      const [rows] = await db.query(
        `SELECT a.user_id, a.role, u.full_name AS name FROM request_task_assignees a JOIN users u ON u.id=a.user_id WHERE a.task_id=?`, [id]);
      const byId = new Map(rows.map(r => [r.user_id, r]));
      perPerson = [];
      for (const it of req.body.assignee_scores) {
        const a = byId.get(+it.user_id);
        const v = Number(it.score);
        if (!a) return res.status(400).json({ success: false, message: 'Có người không thuộc CV này' });
        if (it.score === '' || it.score == null || !scoreOk(v))
          return res.status(400).json({ success: false, message: `Điểm của ${a.name} phải từ 0 đến ${maxScore()}` });
        perPerson.push({ user_id: a.user_id, name: a.name, role: a.role, score: v });
      }
      if (perPerson.length !== rows.length)
        return res.status(400).json({ success: false, message: 'Cần chấm điểm cho TẤT CẢ người thực hiện CV' });
      score = Math.round(perPerson.reduce((s, p) => s + p.score, 0) / perPerson.length * 10) / 10;
    }

    if (score !== undefined && score !== null && score !== '' && !scoreOk(score)) return res.status(400).json({ success: false, message: scoreErr() });
    const scoreChanged = score !== undefined && canScoreT;

    // Score do leader/manager/admin (hoặc creator) chấm
    if (scoreChanged) {
      fields.push('score=?');     vals.push(score);
      fields.push('scored_by=?'); vals.push(req.user.id);
      fields.push('scored_at=NOW()');
    }

    if (!fields.length) return res.json({ success: true });
    // Đổi trạng thái chỉ thành công nếu CV VẪN ở trạng thái vừa đọc phía trên
    const [upd] = await db.query(
      `UPDATE request_tasks SET ${fields.join(',')} WHERE id=?${statusChanged ? ' AND status=?' : ''}`,
      statusChanged ? [...vals, id, task.status] : [...vals, id]);
    if (statusChanged && !upd.affectedRows)
      return res.status(409).json({ success: false, message: 'CV vừa được người khác cập nhật — vui lòng tải lại rồi thử lại' });
    if (perPerson) {
      await db.query(
        `UPDATE request_task_assignees SET score = CASE user_id ${perPerson.map(() => 'WHEN ? THEN ?').join(' ')} END WHERE task_id=?`,
        [...perPerson.flatMap(p => [p.user_id, p.score]), id]);
    } else if (scoreChanged) {
      // Chấm 1 điểm chung → xóa điểm riêng cũ để mọi người nhận đúng điểm chung
      await db.query('UPDATE request_task_assignees SET score=NULL WHERE task_id=?', [id]);
    }

    // 🔔 Thông báo — bắn SAU khi update thành công, không chặn response nếu lỗi
    const io = req.app.get('io');
    const actorName = req.user.full_name || req.user.username;
    const notified = new Set(); // ai đã nhận thông báo cho lần sửa này

    if (statusChanged) {
      let recipients = await getRecipients(id, task.created_by);
      // Nộp hoàn thành → Leader nhóm cần chấm (Set bên dưới bỏ trùng nếu Leader chính là người tạo / người làm)
      if (status === 'scoring') recipients = [...recipients, ...await groupLeaderIds(task.group_id)];

      // Khi CV chuyển sang "reviewing"
      if (status === 'reviewing') {
        const [managers] = await db.query(
          "SELECT id FROM users WHERE role IN ('admin','manager') AND is_active=1"
        );
        recipients = [...new Set([...recipients, ...managers.map(m => m.id)])];
      }
      recipients = [...new Set(recipients.map(Number))];
      recipients.forEach(r => notified.add(r));

      notifyMany(io, recipients, {
        actorId: req.user.id,
        type: 'request_status_changed',
        entityId: id,
        payload: { title: task.title, status, actorName },
      }).catch(err => console.error('[notify status_changed]', err.message));
    }

    if (scoreChanged) {
      const assignees = perPerson || (await db.query('SELECT user_id, score FROM request_task_assignees WHERE task_id=?', [id]))[0];
      assignees.forEach(a => notified.add(a.user_id));
      // Mỗi người nhận thông báo với ĐIỂM CỦA CHÍNH MÌNH
      Promise.all(assignees.map(a => notify(io, {
        userId: a.user_id, actorId: req.user.id, type: 'request_scored', entityId: id,
        payload: { title: task.title, score: a.score != null ? +a.score : score, actorName },
      }))).catch(err => console.error('[notify scored]', err.message));
    }

    await logRequestUpdate(req, task, { id: +id, status, statusChanged, score, scoreChanged, perPerson });

    // 📡 Realtime — báo cho mọi người đang mở trang Requests, và nếu ai đang xem đúng CV này thì tự tải lại chi tiết
    broadcastRequests(req, { taskId: +id, action: statusChanged ? 'status_changed' : 'edited' });

    // 🔔 Admin: tóm tắt mọi thay đổi của lần sửa này
    notifyAdmins(req, {
      taskId: +id, title: title ?? task.title, action: 'edited',
      status: statusChanged ? status : undefined,
      score: scoreChanged ? score : undefined,
      fields: ['title', 'description', 'priority', 'deadline', 'started_at', 'completed_at'].filter(k => req.body[k] !== undefined),
      skip: notified,
    });

    res.json({ success: true });
  } catch (e) { console.error('[update error]', e.message, e.stack); res.status(500).json({ success: false, message: e.message }); }
};

// Tải CV để thay đổi người thực hiện
async function loadAssignableTask(req, res, id, doneMessage = 'CV đã hoàn thành, không thể chỉnh sửa người thực hiện nữa', key = 'req.assign') {
  const [[task]] = await db.query('SELECT title, status, created_by FROM request_tasks WHERE id=?', [id]);
  if (!task) { res.status(404).json({ success: false, message: 'Not found' }); return null; }
  if (['done', 'cancelled'].includes(task.status)) { res.status(400).json({ success: false, message: doneMessage }); return null; }
  if (!(await access.decide(key, req.user, () => taskCtx(id), hasPerm(req.user, 'req.manager') || task.created_by === req.user.id))) {
    res.status(403).json({ success: false, message: 'Chỉ người tạo CV hoặc Manager/Admin mới được thay đổi người thực hiện' });
    return null;
  }
  return task;
}

exports.addAssignee = async (req, res) => {
  try {
    const { user_id } = req.body;
    let role = req.body.role === 'support' ? 'support' : 'main';
    const { id } = req.params;
    const task = await loadAssignableTask(req, res, id, 'CV đã hoàn thành, không thể thêm người nữa');
    if (!task) return;
    if (req.user.role === 'assistant' && !(await assistantScope(req.user.id)).members.has(+user_id))
      return res.status(403).json({ success: false, message: ASSISTANT_GROUP_ONLY });

    if (!canPickRole(req.user)) { // không được chọn → CV chưa có ai chính thì người này làm chính, có rồi thì hỗ trợ
      const [[m]] = await db.query("SELECT 1 AS x FROM request_task_assignees WHERE task_id=? AND role='main' LIMIT 1", [id]);
      role = m ? 'support' : 'main';
    }
    if (role === 'main' && !multiMain()) {
      const [[main]] = await db.query(
        `SELECT u.full_name FROM request_task_assignees a JOIN users u ON u.id=a.user_id
          WHERE a.task_id=? AND a.role='main' AND a.user_id<>? LIMIT 1`, [id, user_id]);
      if (main) return res.status(400).json({ success: false, message: `CV đã có người làm chính (${main.full_name}) — mỗi CV chỉ 1 người làm chính. Hãy thêm với vai trò Hỗ trợ, hoặc đổi vai trò sau.` });
    }
    // CV đã nộp (chờ chấm / chờ Manager duyệt) mà vẫn thêm người → đánh dấu: người này không tham gia lúc làm,
    // Manager phải thấy rõ trước khi cho điểm (tránh thêm người vào chỉ để được hưởng điểm)
    const late = ['scoring', 'reviewing'].includes(task.status);
    await db.query('INSERT IGNORE INTO request_task_assignees (task_id,user_id,role,added_late) VALUES (?,?,?,?)',
      [id, user_id, role === 'support' ? 'support' : 'main', late ? 1 : 0]);
    await db.query("UPDATE request_tasks SET status='assigned' WHERE id=? AND status='pending'", [id]);

    // 📝 Lịch sử thay đổi — thêm người thực hiện
    const [[addedUser]] = await db.query('SELECT full_name FROM users WHERE id=?', [user_id]);
    await logActivity({
      actorId: req.user.id, actionType: 'request_assignee_added', entityType: 'request', entityId: +id,
      description: `${req.user.full_name || req.user.username} đã thêm ${addedUser?.full_name || '?'} vào CV "${task?.title || '?'}" (${role === 'support' ? 'Hỗ trợ' : 'Chính'})`
        + (late ? ` — ⚠️ THÊM SAU KHI CV ĐÃ NỘP (đang "${STATUS_LABEL[task.status] || task.status}")` : ''),
      metadata: { added_user_id: +user_id, role, late, status_when_added: task.status },
    });

    // Thêm sau khi nộp → báo cả Manager (người duyệt điểm cuối), không chỉ Admin
    notifyAdmins(req, { taskId: +id, title: task.title, action: 'assigned',
      target: addedUser?.full_name, role, late, withManagers: late, skip: [user_id] });

    // 🔔 Thông báo cho người được gán
    const io = req.app.get('io');
    notify(io, {
      userId: +user_id,
      actorId: req.user.id,
      type: 'request_assigned',
      entityId: id,
      payload: { title: task?.title, actorName: req.user.full_name || req.user.username },
    }).catch(err => console.error('[notify assigned]', err.message));

    // 📡 Realtime
    broadcastRequests(req, { taskId: +id, action: 'assignee_added' });

    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// PUT /requests/:id/assign/:userId/role { role
exports.setAssigneeRole = async (req, res) => {
  const conn = await db.getConnection();
  try {
    const { id, userId } = req.params;
    const role = req.body.role === 'support' ? 'support' : 'main';
    if (!canPickRole(req.user)) return res.status(403).json({ success: false, message: PICK_ROLE_OFF });
    const task = await loadAssignableTask(req, res, id, undefined, 'req.assign_role');
    if (!task) return;

    const [rows] = await conn.query(
      `SELECT a.user_id, a.role, u.full_name FROM request_task_assignees a JOIN users u ON u.id=a.user_id WHERE a.task_id=?`, [id]);
    const target = rows.find(r => r.user_id === +userId);
    if (!target) return res.status(404).json({ success: false, message: 'Người này không thuộc CV' });
    if (target.role === role) return res.json({ success: true });
    // hạ người chính cuối cùng → người kế tiếp tự lên làm chính (CV luôn còn ít nhất 1 người chính)
    let promoted = null;
    if (role === 'support' && !rows.some(r => r.role === 'main' && r.user_id !== +userId)) {
      promoted = rows.find(r => r.user_id !== +userId);
      if (!promoted) return res.status(400).json({ success: false, message: 'CV chỉ có 1 người nên người này phải làm Chính — thêm người khác vào rồi mới chuyển sang Hỗ trợ' });
    }

    // chỉ 1 người chính → người chính cũ tự sang hỗ trợ; nhiều người chính → giữ nguyên
    const oldMains = role === 'main' && !multiMain() ? rows.filter(r => r.role === 'main') : [];
    await conn.beginTransaction();
    if (oldMains.length) await conn.query("UPDATE request_task_assignees SET role='support' WHERE task_id=? AND role='main'", [id]);
    await conn.query('UPDATE request_task_assignees SET role=? WHERE task_id=? AND user_id=?', [role, id, userId]);
    if (promoted) await conn.query("UPDATE request_task_assignees SET role='main' WHERE task_id=? AND user_id=?", [id, promoted.user_id]);
    await conn.commit();

    const actor = req.user.full_name || req.user.username;
    await logActivity({
      actorId: req.user.id, actionType: 'request_updated', entityType: 'request', entityId: +id,
      description: role === 'main'
        ? `${actor} đã chọn ${target.full_name} làm CHÍNH trong CV "${task.title}"${oldMains.length ? ` (${oldMains.map(m => m.full_name).join(', ')} chuyển sang hỗ trợ)` : ''}`
        : `${actor} đã chuyển ${target.full_name} sang HỖ TRỢ trong CV "${task.title}"${promoted ? ` (${promoted.full_name} lên làm chính)` : ''}`,
      metadata: { user_id: +userId, role, demoted: oldMains.map(m => m.user_id), promoted: promoted?.user_id || null },
    });
    broadcastRequests(req, { taskId: +id, action: 'edited' });
    res.json({ success: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ success: false, message: e.message });
  } finally { conn.release(); }
};

exports.removeAssignee = async (req, res) => {
  try {
    const { id, userId } = req.params;
    const task = await loadAssignableTask(req, res, id);
    if (!task) return;

    const [[removedUser]] = await db.query('SELECT full_name FROM users WHERE id=?', [userId]);
    await db.query('DELETE FROM request_task_assignees WHERE task_id=? AND user_id=?', [id, userId]);
    // Xóa đúng người làm chính → người được thêm sớm nhất còn lại lên làm chính (CV luôn có 1 người chính)
    await db.query(
      `UPDATE request_task_assignees SET role='main' WHERE task_id=? AND NOT EXISTS
         (SELECT 1 FROM (SELECT 1 FROM request_task_assignees WHERE task_id=? AND role='main') m)
       ORDER BY id LIMIT 1`, [id, id]);

    // 📝 Lịch sử thay đổi — xóa người thực hiện
    await logActivity({
      actorId: req.user.id, actionType: 'request_assignee_removed', entityType: 'request', entityId: +id,
      description: `${req.user.full_name || req.user.username} đã xóa ${removedUser?.full_name || '?'} khỏi CV "${task?.title || '?'}"`,
      metadata: { removed_user_id: +userId },
    });

    notifyAdmins(req, { taskId: +id, title: task.title, action: 'unassigned', target: removedUser?.full_name });

    // 📡 Realtime
    broadcastRequests(req, { taskId: +id, action: 'assignee_removed' });

    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /requests/:id/claim — user thường tự "nhận" 1 CV đang ở trạng thái chờ
exports.claim = async (req, res) => {
  try {
    const { id } = req.params;
    const [[task]] = await db.query('SELECT * FROM request_tasks WHERE id=?', [id]);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });

    // Kiểm tra cột 'started_by' có tồn tại không trước khi ghi
    const hasStartedBy = (await getColumns('request_tasks')).has('started_by');

    // ⚠️ DÙNG NOW() CỦA MYSQL, KHÔNG tự tính giờ bằng new Date().toISOString() ở Node
    const [claimed] = await db.query(
      `UPDATE request_tasks SET status='in_progress', started_at=NOW()${hasStartedBy ? ', started_by=?' : ''}
        WHERE id=? AND status='pending'
          AND NOT EXISTS (SELECT 1 FROM request_task_assignees a WHERE a.task_id=?)`,
      hasStartedBy ? [req.user.id, id, id] : [id, id]);
    if (!claimed.affectedRows) {
      return res.status(400).json({ success: false, message: 'CV này đã có người nhận hoặc không còn ở trạng thái chờ' });
    }
    await db.query('INSERT IGNORE INTO request_task_assignees (task_id,user_id,role) VALUES (?,?,?)',
      [id, req.user.id, 'main']);

    const actorName = req.user.full_name || req.user.username;

    // 📝 Activity log — ghi vào request_task_comments (hiện trong tab Nhắn tin)
    await db.query(
      'INSERT INTO request_task_comments (task_id,user_id,content,message,type) VALUES ?',
      [[`${actorName} đã tự nhận công việc này.`, 'Công việc đã tự động bắt đầu.']
        .map(msg => [id, req.user.id, msg, msg, 'system'])]
    ).catch(e => console.error('[system comment]', e.message));

    // 📝 Lịch sử thay đổi — ghi vào activity_logs để hiện trong Timeline "Tiến trình" ở chi tiết CV
    await logActivity({
      actorId: req.user.id, actionType: 'request_assignee_added', entityType: 'request', entityId: +id,
      description: `${actorName} đã tự nhận và bắt đầu công việc "${task.title}"`,
      metadata: { added_user_id: req.user.id, role: 'main', self_assigned: true },
    });

    notifyAdmins(req, { taskId: +id, title: task.title, action: 'claimed', skip: [task.created_by] });

    // 🔔 Báo cho người tạo CV biết đã có người nhận
    const io = req.app.get('io');
    notify(io, {
      userId: task.created_by,
      actorId: req.user.id,
      type: 'request_claimed',
      entityId: id,
      payload: { title: task.title, actorName },
    }).catch(err => console.error('[notify claimed]', err.message));

    // 📡 Realtime
    broadcastRequests(req, { taskId: +id, action: 'claimed' });

    res.json({ success: true, data: { status: 'in_progress' } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /requests/:id/recall — người thực hiện thu hồi bài nộp (xem recallDenied)
exports.recall = async (req, res) => {
  try {
    const id = +req.params.id;
    const [[task]] = await db.query('SELECT * FROM request_tasks WHERE id=?', [id]);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });
    const [[mine]] = await db.query('SELECT 1 AS ok FROM request_task_assignees WHERE task_id=? AND user_id=?', [id, req.user.id]);
    const why = recallDenied(task, !!mine);
    if (why) return res.status(why.status).json({ success: false, message: why.message });

    // Điều kiện nhắc lại trong câu UPDATE: Leader chấm đúng lúc này thì chỉ 1 bên thắng, không thu hồi "đè" lên điểm vừa chấm
    const [r] = await db.query(
      `UPDATE request_tasks SET status='in_progress', completed_at=NULL
        WHERE id=? AND status=? AND (scored_at IS NULL OR completed_at IS NULL OR scored_at < completed_at)`,
      [id, task.status]);
    if (!r.affectedRows) return res.status(409).json({ success: false, message: 'CV vừa được chấm / đổi trạng thái — tải lại để xem' });

    const actorName = req.user.full_name || req.user.username;
    await logActivity({
      actorId: req.user.id, actionType: 'request_updated', entityType: 'request', entityId: id,
      description: `${actorName} đã THU HỒI bài nộp CV #${id} "${task.title}" (${STATUS_LABEL[task.status] || task.status} → ${STATUS_LABEL.in_progress || 'in_progress'}) để làm tiếp`,
      metadata: { recalled: true, old_status: task.status, old_completed_at: task.completed_at },
    });
    // báo người tạo + những người cùng làm (người chấm khỏi chờ CV này nữa)
    const recipients = [...new Set([...(await getRecipients(id, task.created_by)), ...await groupLeaderIds(task.group_id)].map(Number))]
      .filter(u => u !== req.user.id);
    notifyMany(req.app.get('io'), recipients, {
      actorId: req.user.id, type: 'request_recalled', entityId: id,
      payload: { title: task.title, actorName },
    }).catch(err => console.error('[notify recalled]', err.message));
    broadcastRequests(req, { taskId: id, action: 'status_changed' });
    notifyAdmins(req, { taskId: id, title: task.title, action: 'edited', status: 'in_progress', skip: [...recipients, req.user.id] });

    res.json({ success: true });
  } catch (e) { console.error('[recall error]', e.message); res.status(500).json({ success: false, message: e.message }); }
};

// POST /requests/:id/comments Hỗ trợ 2 kiểu gửi lên
exports.addComment = async (req, res) => {
  try {
    const { content, message, type } = req.body;
    const text = content || message || '';

    if (!text && !req.file) {
      return res.status(400).json({ success: false, message: 'content required' });
    }
    if (!(await access.decide('req.comment', req.user, () => taskCtx(req.params.id), true))) {
      if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(403).json({ success: false, message: 'Bạn không có quyền bình luận trong CV này' });
    }

    const colNames = await getColumns('request_task_comments');

    const fields = ['task_id', 'user_id'];
    const vals   = [req.params.id, req.user.id];

    if (colNames.has('content')) { fields.push('content'); vals.push(text); }
    if (colNames.has('message')) { fields.push('message'); vals.push(text); }

    if (colNames.has('type')) {
      const safeType = ['comment', 'history', 'system'].includes(type) ? type : 'comment';
      fields.push('type'); vals.push(safeType);
    }

    if (req.file) {
      if (colNames.has('file_name'))   { fields.push('file_name');   vals.push(req.file.originalname); }
      if (colNames.has('stored_name')) { fields.push('stored_name'); vals.push(req.file.filename); }
      if (colNames.has('file_url'))    { fields.push('file_url');    vals.push('/uploads/' + req.file.filename); }
      // Log ra console nếu backend nhận được file nhưng DB chưa có cột để lưu
      if (!colNames.has('file_name')) {
        console.warn('[addComment] Nhận được file nhưng bảng request_task_comments chưa có cột file_name/stored_name/file_url — file sẽ KHÔNG được lưu.');
      }
    }

    const [r] = await db.query(
      `INSERT INTO request_task_comments (${fields.join(',')}) VALUES (${fields.map(() => '?').join(',')})`,
      vals
    );

    // 💬 người đang mở CV này thấy tin mới ngay + tắt "… đang nhắn" của người gửi
    taskRooms.emitComment(req.app.get('io'), req.params.id, { id: r.insertId, userId: req.user.id });
    await notifyComment(req).catch(err => console.error('[notify commented]', err.message));
    res.status(201).json({ success: true, data: { id: r.insertId } });
  } catch (e) {
    console.error('[addComment error]', e.message, e.stack);
    res.status(500).json({ success: false, message: e.message });
  }
};

// 🔔 Helper dùng chung cho cả 2 nhánh (try + fallback) của addComment
async function notifyComment(req) {
  const [[task]] = await db.query('SELECT title, created_by FROM request_tasks WHERE id=?', [req.params.id]);
  if (!task) return;
  const recipients = await getRecipients(req.params.id, task.created_by);
  const io = req.app.get('io');
  await notifyMany(io, recipients, {
    actorId: req.user.id,
    type: 'request_commented',
    entityId: req.params.id,
    payload: { title: task.title, actorName: req.user.full_name || req.user.username },
  });
}

// Endpoint chấm điểm riêng (nếu frontend còn dùng route này thay vì PUT /requests/:id)
exports.score = async (req, res) => {
  try {
    const { score } = req.body;
    if (score === undefined) return res.status(400).json({ success: false, message: 'score required' });
    if (!scoreOk(score)) return res.status(400).json({ success: false, message: scoreErr() });
    // Lấy điểm CŨ trước khi ghi đè để log được "cũ → mới"
    const [[[task]], [assignees]] = await Promise.all([
      db.query('SELECT title, score FROM request_tasks WHERE id=?', [req.params.id]),
      db.query('SELECT user_id FROM request_task_assignees WHERE task_id=?', [req.params.id]),
    ]);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });
    await db.query('UPDATE request_tasks SET score=?,scored_by=?,scored_at=NOW() WHERE id=?',
      [score, req.user.id, req.params.id]);
    await db.query('UPDATE request_task_assignees SET score=NULL WHERE task_id=?', [req.params.id]); // điểm chung thay điểm riêng
    cache.clear('req:'); cache.clear('dash:');

    const who = await getAssigneeInfo(req.params.id);
    await logActivity({
      actorId: req.user.id, actionType: 'request_scored', entityType: 'request', entityId: +req.params.id,
      description: `${req.user.full_name || req.user.username} đã ${task.score == null ? 'chấm' : 'SỬA'} điểm CV #${req.params.id} "${task.title}": ${fmtScore(task.score)} → ${fmtScore(score)}${who.text ? ` — cho ${who.text}` : ''}`,
      metadata: { old_score: task.score, new_score: score, assignees: who.list },
    });
    const io = req.app.get('io');
    notifyMany(io, assignees.map(a => a.user_id), {
      actorId: req.user.id,
      type: 'request_scored',
      entityId: req.params.id,
      payload: { title: task?.title, score, actorName: req.user.full_name || req.user.username },
    }).catch(err => console.error('[notify scored]', err.message));
    notifyAdmins(req, { taskId: +req.params.id, title: task?.title, action: 'edited', score, skip: assignees.map(a => a.user_id) });

    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

exports.remove = async (req, res) => {
  try {
    const [[task]] = await db.query('SELECT title, created_by, status FROM request_tasks WHERE id=?', [req.params.id]);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });
    const why = await deleteDenied(req.user, req.params.id, task);
    if (why) return res.status(403).json({ success: false, message: why });
    // Ghi lại điểm + người thực hiện TRƯỚC khi xóa (xóa CV đã tính điểm = trừ điểm của họ)
    const [[scoreRow]] = await db.query('SELECT score FROM request_tasks WHERE id=?', [req.params.id]);
    const who = await getAssigneeInfo(req.params.id);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      for (const t of ['request_task_assignees', 'request_task_comments', 'request_task_files', 'request_task_links']) {
        await conn.query(`DELETE FROM ${t} WHERE task_id=?`, [req.params.id]);
      }
      await conn.query('DELETE FROM request_tasks WHERE id=?', [req.params.id]);
      await conn.commit();
    } catch (err) { await conn.rollback(); throw err; }
    finally { conn.release(); }

    // 📝 Lịch sử thay đổi — xóa CV (lấy title TRƯỚC khi xóa, ở trên)
    await logActivity({
      actorId: req.user.id, actionType: 'request_deleted', entityType: 'request', entityId: +req.params.id,
      description: `${req.user.full_name || req.user.username} đã xóa CV #${req.params.id} "${task.title}" (trạng thái: ${STATUS_LABEL[task.status] || task.status}, điểm: ${fmtScore(scoreRow.score)})${who.text ? ` — của ${who.text}` : ''}`,
      metadata: { status: task.status, score: scoreRow.score, assignees: who.list },
    });

    notifyAdmins(req, { taskId: +req.params.id, title: task.title, action: 'deleted' });

    // 📡 Realtime — action:'deleted' để frontend biết ĐÓNG panel chi tiết nếu đang mở đúng CV này
    broadcastRequests(req, { taskId: +req.params.id, action: 'deleted' });

    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// POST /requests/:id/files — upload file
exports.uploadFile = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'No file' });
    const { id } = req.params;
    const { originalname, filename, size, mimetype } = req.file;
    if (!(await access.decide('req.attach_file', req.user, () => taskCtx(id), true))) {
      fs.promises.unlink(req.file.path).catch(() => {}); // file đã lưu tạm → xóa
      return res.status(403).json({ success: false, message: 'Bạn không có quyền đính kèm file vào CV này' });
    }

    // Kiểm tra cột nào tồn tại
    const colNames = await getColumns('request_task_files');

    const fields = ['task_id','filename'];
    const vals   = [id, originalname];

    if (colNames.has('stored_name'))  { fields.push('stored_name');  vals.push(filename); }
    if (colNames.has('filesize'))     { fields.push('filesize');      vals.push(size); }
    if (colNames.has('mimetype'))     { fields.push('mimetype');      vals.push(mimetype); }
    if (colNames.has('uploaded_by'))  { fields.push('uploaded_by');   vals.push(req.user.id); }
    if (colNames.has('file_path'))    { fields.push('file_path');     vals.push('/uploads/' + filename); }
    if (colNames.has('filepath'))     { fields.push('filepath');      vals.push('/uploads/' + filename); }
    if (colNames.has('original_name')){ fields.push('original_name'); vals.push(originalname); }

    await db.query(
      `INSERT INTO request_task_files (${fields.join(',')}) VALUES (${fields.map(()=>'?').join(',')})`,
      vals
    );

    res.json({ success: true, data: {
      filename: originalname,
      stored_name: filename,
      url: `/uploads/${filename}`,
      filesize: Math.round(size/1024) + ' KB',
      mimetype,
    }});
  } catch (e) { console.error('[uploadFile]', e.message); res.status(500).json({ success: false, message: e.message }); }
};

// DELETE /requests/:id/files/:fileId
exports.deleteFile = async (req, res) => {
  try {
    const [[file]] = await db.query(
      `SELECT f.*, rt.created_by AS task_creator FROM request_task_files f
         JOIN request_tasks rt ON rt.id=f.task_id WHERE f.id=? AND f.task_id=?`,
      [req.params.fileId, req.params.id]);
    if (!file) return res.status(404).json({ success: false, message: 'Not found' });
    // Chỉ người tải file lên, người tạo CV hoặc Manager/Admin mới được xóa
    if (file.uploaded_by !== req.user.id && !(await access.decide('req.attach_delete', req.user, () => taskCtx(file.task_id),
      file.task_creator === req.user.id || hasPerm(req.user, 'req.delete'))))
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xóa file này' });
    // Xóa file vật lý
    if (file.stored_name) {
      const filePath = path.join(__dirname, '../uploads', path.basename(file.stored_name));
      await fs.promises.unlink(filePath).catch(() => {}); // file có thể đã bị xóa tay
    }
    await db.query('DELETE FROM request_task_files WHERE id=?', [req.params.fileId]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// ── Link đính kèm ──────────────────────────────────────────────────
// Chỉ nhận http/https: chặn "javascript:..." (bấm vào là chạy mã trên trang) và các kiểu link lạ
function cleanUrl(raw) {
  let v = String(raw || '').trim();
  if (!v || v.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'http://' + v; // "intranet/tai-lieu" → "http://intranet/tai-lieu"
  try {
    const u = new URL(v);
    return ['http:', 'https:'].includes(u.protocol) && u.hostname ? u.href : null;
  } catch { return null; }
}

// Ngữ cảnh 1 CV cho bộ phân quyền (chỉ truy vấn khi Admin đã chỉnh hành động đó)
// Ai xóa được CV này — dùng chung cho nút Xóa (getOne → can_delete) và API xóa → không còn nút hiện mà bấm bị chặn
// trả về lý do bị chặn, hoặc null nếu được xóa
async function deleteDenied(user, taskId, task) {
  const doneTask = ['done', 'archived'].includes(task.status);
  if (access.isTuned(user, 'req.delete')) {
    // Admin đã chỉnh "Xóa CV": theo phạm vi; CV đã hoàn thành chỉ xóa được khi có "Tất cả CV"
    const r = await access.can(user, 'req.delete', await taskCtx(taskId));
    if (!r.ok) return 'Bạn không có quyền xóa CV này';
    if (doneTask && !r.scope.s.includes('all')) return 'CV đã hoàn thành (đã tính điểm) — bạn không có quyền xóa';
    return null;
  }
  // Trước đây route chỉ cần đăng nhập → user thường xóa được CV của bất kỳ ai
  const isAdmin = hasPerm(user, 'req.delete');
  if (!isAdmin && (task.created_by !== user.id || user.role === 'assistant')) return 'Chỉ người tạo CV hoặc Manager/Admin mới được xóa CV';
  if (!isAdmin && doneTask) return 'CV đã hoàn thành (đã tính điểm) — chỉ Manager/Admin mới được xóa';
  return null;
}

// ↩️ Thu hồi bài nộp: người thực hiện lỡ bấm "Nộp hoàn thành" khi chưa xong → kéo CV về "Đang làm".
// Chỉ được khi CV đang chờ chấm (scoring / reviewing) và CHƯA ai chấm điểm kể từ lúc nộp
// (điểm "dự kiến" nhập lúc tạo CV không tính — nên so scored_at với completed_at, không nhìn cột score).
const RECALLABLE = ['scoring', 'reviewing'];
const scoredSinceSubmit = (task) =>
  !!task.scored_at && (!task.completed_at || new Date(task.scored_at) >= new Date(task.completed_at));
// Trả về null nếu được thu hồi, ngược lại { status: mã HTTP, message: lý do }
function recallDenied(task, isAssignee) {
  if (!isAssignee) return { status: 403, message: 'Chỉ người thực hiện CV mới thu hồi được bài nộp' };
  if (!RECALLABLE.includes(task.status)) return { status: 409, message: 'CV không ở trạng thái chờ chấm — không có gì để thu hồi' };
  if (scoredSinceSubmit(task)) return { status: 409, message: 'CV đã được chấm điểm — không thu hồi được nữa, hãy nhắn người chấm' };
  return null;
}

async function taskCtx(taskId) {
  const [[[t]], [a]] = await Promise.all([
    db.query('SELECT created_by, group_id FROM request_tasks WHERE id=?', [taskId]),
    db.query('SELECT user_id FROM request_task_assignees WHERE task_id=?', [taskId]),
  ]);
  return { task: { created_by: t?.created_by, group_id: t?.group_id, assignee_ids: a.map(x => x.user_id) } };
}

// Người tạo CV, người thực hiện, Leader/Manager/Admin
async function canTouchTask(req, task) {
  if (hasPerm(req.user, 'req.leader') || hasPerm(req.user, 'req.manager') || task.created_by === req.user.id) return true;
  const [[a]] = await db.query('SELECT 1 AS x FROM request_task_assignees WHERE task_id=? AND user_id=?', [task.id, req.user.id]);
  return !!a;
}

// POST /requests/:id/links { url, title }
exports.addLink = async (req, res) => {
  try {
    const [[task]] = await db.query('SELECT id, title, created_by FROM request_tasks WHERE id=?', [req.params.id]);
    if (!task) return res.status(404).json({ success: false, message: 'Not found' });
    if (!(await access.decide('req.attach_link', req.user, () => taskCtx(task.id), await canTouchTask(req, task))))
      return res.status(403).json({ success: false, message: 'Bạn không tham gia CV này' });
    const url = cleanUrl(req.body.url);
    if (!url) return res.status(400).json({ success: false, message: 'Link không hợp lệ (chỉ nhận http:// hoặc https://)' });
    const title = String(req.body.title || '').trim().slice(0, 200) || null;
    const [r] = await db.query('INSERT INTO request_task_links (task_id, url, title, added_by) VALUES (?,?,?,?)', [task.id, url, title, req.user.id]);
    await logActivity({
      actorId: req.user.id, actionType: 'request_link_added', entityType: 'request', entityId: task.id,
      description: `${req.user.full_name || req.user.username} đã đính kèm link${title ? ` "${title}"` : ''} vào CV #${task.id} "${task.title}": ${url}`,
      metadata: { link_id: r.insertId, url, title },
    });
    broadcastRequests(req, { taskId: task.id, action: 'edited' });
    res.status(201).json({ success: true, data: { id: r.insertId, url, title } });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};

// DELETE /requests/:id/links/:linkId — người thêm link, người tạo CV hoặc Manager/Admin
exports.deleteLink = async (req, res) => {
  try {
    const [[link]] = await db.query(
      `SELECT l.*, rt.created_by AS task_creator, rt.title AS task_title FROM request_task_links l
         JOIN request_tasks rt ON rt.id=l.task_id WHERE l.id=? AND l.task_id=?`, [req.params.linkId, req.params.id]);
    if (!link) return res.status(404).json({ success: false, message: 'Not found' });
    if (link.added_by !== req.user.id && !(await access.decide('req.attach_delete', req.user, () => taskCtx(link.task_id),
      link.task_creator === req.user.id || hasPerm(req.user, 'req.delete'))))
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xóa link này' });
    await db.query('DELETE FROM request_task_links WHERE id=?', [link.id]);
    await logActivity({
      actorId: req.user.id, actionType: 'request_link_removed', entityType: 'request', entityId: link.task_id,
      description: `${req.user.full_name || req.user.username} đã xóa link${link.title ? ` "${link.title}"` : ''} khỏi CV #${link.task_id} "${link.task_title}": ${link.url}`,
      metadata: { url: link.url, title: link.title },
    });
    broadcastRequests(req, { taskId: link.task_id, action: 'edited' });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, message: e.message }); }
};
