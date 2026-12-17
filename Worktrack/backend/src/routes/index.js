const router = require('express').Router();
const auth   = require('../middleware/auth');
const cache  = require('../config/cache');
const access = require('../config/access');
const upload = require('../middleware/upload');
const aC  = require('../controllers/auth.controller');
const uC  = require('../controllers/users.controller');
// File Excel nhập tài khoản chỉ cần đọc trong bộ nhớ, không lưu xuống đĩa
const memUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const gC  = require('../controllers/groups.controller');
const dC  = require('../controllers/daily.controller');
const rC  = require('../controllers/requests.controller');
const dbC = require('../controllers/dashboard.controller');
const nC  = require('../controllers/Notifications.controller');
const alC = require('../controllers/Activitylog.controller');
const wlC = require('../controllers/worklog.controller');

// ── Auth ──
router.post('/auth/login',   aC.login);
router.post('/auth/refresh', aC.refresh);
router.post('/auth/logout',  aC.logout);
router.get ('/auth/me',      auth(), aC.me);
router.post('/auth/change-password', auth(), aC.changePassword);
// Ảnh đại diện (Admin bật / tắt ở Quản trị → Cài đặt) — ảnh đã thu nhỏ ở trình duyệt nên giới hạn 2MB
const avatarUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
router.post  ('/auth/avatar',        auth(), avatarUpload.single('file'), (req, res) => uC.uploadAvatar(req, res));
router.delete('/auth/avatar',        auth(), (req, res) => uC.removeAvatar(req, res));
router.delete('/users/:id/avatar',   auth.can('user.avatar_remove', { roles: ['manager'] }), (req, res) => uC.removeAvatar(req, res));

// Mọi thao tác ghi vào nhóm / người dùng làm danh sách nhóm
const clearGroupCache = (req, res, next) => {
  if (req.method === 'GET') return next();
  cache.clear('grp:'); access.invalidate();
  res.on('finish', () => { cache.clear('grp:'); access.invalidate(); });
  next();
};
router.use(['/users', '/groups'], clearGroupCache);

// ── Users — static routes TRƯỚC dynamic :id ──
router.get   ('/users',                    auth(),                              uC.list);
router.post  ('/users',                    auth.can('user.create', { perms: ['user.manage'] }), uC.create);
// Nhập từ Excel: cùng quyền với "Tạo tài khoản" (Leader chỉ nhân viên — kiểm tra trong importUsers)
// Yêu cầu chờ Leader nhóm khác duyệt (đổi vai trò / khóa / chuyển nhóm tài khoản nhóm khác)
router.get   ('/users/approvals',             auth(), uC.listApprovals);
router.post  ('/users/approvals/:id/approve', auth(), uC.approve);
router.post  ('/users/approvals/:id/reject',  auth(), uC.reject);
router.post  ('/users/approvals/:id/cancel',  auth(), uC.cancelApproval);
router.post  ('/users/approvals/hide-done',   auth(), uC.hideApproval);
router.post  ('/users/approvals/:id/hide',    auth(), uC.hideApproval);
router.post  ('/users/import',             auth.can('user.import', { perms: ['user.import'] }), uC.importUsers);
router.get   ('/users/import/template',    auth.can('user.import', { perms: ['user.import'] }), uC.importTemplate);
router.post  ('/users/import/parse',       auth.can('user.import', { perms: ['user.import'] }), memUpload.single('file'), uC.parseImportFile);
router.put   ('/users/:id',                auth(),                              uC.update);
router.delete('/users/:id',                auth.can('user.delete', { perms: ['user.manage'] }), uC.remove);
router.post  ('/users/:id/reset-password', auth.can('user.reset_password', { perms: ['user.manage'] }),  uC.resetPassword);

// ── Groups ── Leader KHÔNG có quyền gì ở đây — chỉ được tạo tài khoản user (ở trên)
router.get   ('/groups',                     auth(),                              gC.list);
router.post  ('/groups',                     auth.can('group.create', { perms: ['group.manage'] }), gC.create);
router.put   ('/groups/:id',                 auth.can('group.edit', { roles: ['manager'] }), gC.update);
router.delete('/groups/:id',                 auth(['admin']),                    gC.remove);
router.post  ('/groups/:id/members',         auth.can('group.members', { perms: ['group.manage'] }), gC.addMember);
router.delete('/groups/:id/members/:userId', auth.can('group.members', { perms: ['group.manage'] }), gC.removeMember);

// ── Daily Tasks — static routes TRƯỚC dynamic ──
router.get('/daily/board',                    auth(),                          dC.getBoardData);
router.get('/daily/page-data',                auth(),                          dC.getPageData);
router.get('/daily/logs/week',                auth(),                          dC.getWeekLogs);
// ⚠️ MỚI — lịch sử ghi chú của ĐÚNG 1 ô
router.get('/daily/note-history',             auth(),                          dC.getNoteHistory);
router.get('/daily/logs',                     auth(),                          dC.getLogs);
router.post('/daily/logs',                    auth.can('daily.template', { perms: ['daily.manage'] }), dC.saveLogs);
router.get   ('/daily/task-groups',           auth(),                          dC.listGroups);
router.post  ('/daily/task-groups',           auth.can('daily.template', { perms: ['daily.manage'] }), dC.createGroup);
router.put   ('/daily/task-groups/:id',       auth.can('daily.template', { perms: ['daily.manage'] }), dC.updateGroup);
router.delete('/daily/task-groups/:id',       auth.can('daily.template', { perms: ['daily.manage'] }), dC.deleteGroup);
router.get   ('/daily/task-groups/:groupId/tasks', auth(),                    dC.listTasks);
router.post  ('/daily/task-groups/:groupId/tasks', auth.can('daily.template', { perms: ['daily.manage'] }), dC.createTask);
router.put   ('/daily/tasks/:id',             auth.can('daily.template', { perms: ['daily.manage'] }), dC.updateTask);
router.delete('/daily/tasks/:id',             auth.can('daily.template', { perms: ['daily.manage'] }), dC.deleteTask);

// Công việc hằng ngày (user tự ghi việc, Leader chấm cả ngày)
router.get   ('/worklog/members',       auth(), wlC.members);
router.get   ('/worklog',               auth(), wlC.week);
router.post  ('/worklog/entries',       auth(), wlC.createEntry);
router.put   ('/worklog/entries/:id',   auth(), wlC.updateEntry);
router.delete('/worklog/entries/:id',   auth(), wlC.deleteEntry);
router.put   ('/worklog/scores',        auth.can(['wl.score', 'wl.score_edit'], { perms: ['wl.score'] }), wlC.scoreDay);
router.put   ('/worklog/review',        auth(['admin', 'manager']), wlC.reviewDay); // bước Manager duyệt (🔀 Quy trình)
router.get   ('/worklog/history',       auth(), wlC.history);
router.put   ('/worklog/offs',          auth(), wlC.setDayOff);
router.delete('/worklog/offs',          auth(), wlC.removeDayOff);
router.get   ('/worklog/export',        auth(), wlC.exportReport);
router.get   ('/worklog/overview',      auth(), wlC.overview);
router.get   ('/worklog/pending',       auth(), wlC.pending);
router.get   ('/worklog/holidays',      auth(), wlC.listHolidays);
router.put   ('/worklog/holidays',      auth.can('wl.holidays', { perms: ['wl.holidays'] }), wlC.setHolidays);
router.delete('/worklog/holidays',      auth.can('wl.holidays', { perms: ['wl.holidays'] }), wlC.removeHolidays);

// ── Requests ──
router.get   ('/requests',                    auth(), rC.list);
router.get   ('/requests/:id',                auth(), rC.getOne);
router.get   ('/requests/:id/activity',       auth(), rC.getActivity);
router.post  ('/requests',                    auth.can('req.create', { perms: ['req.create'] }), rC.create);
router.put   ('/requests/:id',                auth(), rC.update);
router.post  ('/requests/:id/assign',         auth(), rC.addAssignee);
router.delete('/requests/:id/assign/:userId', auth(), rC.removeAssignee);
router.put   ('/requests/:id/assign/:userId/role', auth(), rC.setAssigneeRole);
router.post  ('/requests/:id/claim',          auth(), rC.claim);
router.post  ('/requests/:id/recall',         auth(), rC.recall);   // người làm thu hồi bài nộp
// ⚠️ Thêm upload.single('file') để đọc được multipart/form-data khi frontend gửi kèm tệp đính kèm
router.post  ('/requests/:id/comments',       auth(), upload.single('file'), rC.addComment);
// Chấm điểm trực tiếp, bỏ qua luồng scoring
router.post  ('/requests/:id/score',          auth.can('req.score_direct', { perms: ['req.manager'] }), rC.score);
router.delete('/requests/:id',                auth(), rC.remove);

// File upload
router.post  ('/requests/:id/files',          auth(), upload.single('file'), rC.uploadFile);
router.delete('/requests/:id/files/:fileId',  auth(), rC.deleteFile);
router.post  ('/requests/:id/links',          auth(), rC.addLink);
router.delete('/requests/:id/links/:linkId',  auth(), rC.deleteLink);

// Dashboard
router.get ('/dashboard/debug',              auth(['admin']), dbC.debug);
router.get ('/dashboard/scores',             auth(), dbC.getScores);
router.post('/dashboard/lock',               auth.can('dash.lock', { perms: ['dash.lock'] }), dbC.lockPeriod);
router.get ('/dashboard/excel/:filename',    auth.can('dash.export', { perms: ['dash.export'] }), dbC.downloadExcel);
router.get ('/dashboard/last-export',        auth.can(['dash.export', 'dash.lock'], { perms: ['dash.export', 'dash.lock'] }), dbC.getLastExport);
router.get ('/dashboard/exports',            auth.can('dash.export', { perms: ['dash.export'] }), dbC.getExportList);

// ── Notifications — static routes TRƯỚC dynamic :id ──
router.get ('/notifications/unread-count', auth(), nC.unreadCount);
router.post('/notifications/read-all',     auth(), nC.markAllRead);
router.get ('/notifications',              auth(), nC.list);
router.post('/notifications/:id/read',     auth(), nC.markRead);
router.use('/dashboard', require('./dashboard.routes'));

// ── Quản trị — CHỈ Admin: phân quyền + sửa CV toàn quyền ──
const adC = require('../controllers/admin.controller');
router.get ('/admin/permissions',          auth(['admin']), adC.getPermissions);
router.get ('/admin/permissions/user/:id', auth(['admin']), adC.getUserPermissions);
router.put ('/admin/permissions/role',     auth(['admin']), adC.setRolePermission);
router.put ('/admin/permissions/user',     auth(['admin']), adC.setUserPermission);
router.get ('/admin/requests',             auth(['admin']), adC.searchRequests);
router.get ('/admin/requests/:id',         auth(['admin']), adC.getRequest);
router.put ('/admin/requests/:id',         auth(['admin']), adC.updateRequest);
router.get ('/admin/settings',             auth(['admin']), adC.getSettings);
router.get ('/admin/access',               auth(['admin']), adC.getAccess);
router.get ('/admin/access/user/:id',      auth(['admin']), adC.getAccessUser);
router.put ('/admin/access',               auth(['admin']), adC.setAccess);
router.post('/admin/access/check',         auth(['admin']), adC.checkAccess);
router.get ('/admin/workflow',             auth(['admin']), adC.getWorkflow);
router.put ('/admin/workflow',             auth(['admin']), adC.setWorkflow);
router.post('/admin/workflow/preview',     auth(['admin']), adC.previewWorkflow);
router.put ('/admin/settings',             auth(['admin']), adC.setSetting);
router.get ('/admin/score-overflow',        auth(['admin']), adC.scoreOverflow);
router.post('/admin/score-clamp',           auth(['admin']), adC.scoreClamp);
// Ủy quyền: Leader / Manager cấp-thu hồi quyền cấp Leader cho nhân viên nhóm mình (quyền perm.delegate)
router.get ('/permissions/roles',          auth.can(['user.create', 'user.import', 'user.change_role'], { perms: ['user.manage', 'user.import'] }), adC.roleSummary);
router.get ('/permissions/delegate',       auth.can('perm.delegate', { perms: ['perm.delegate'] }), adC.getDelegation);
router.put ('/permissions/delegate',       auth.can('perm.delegate', { perms: ['perm.delegate'] }), adC.setDelegation);

// ── Activity Log — LỊCH SỬ THAY ĐỔI, chỉ admin/manager được xem ──
router.get('/activity-logs',             auth.can('log.view', { perms: ['log.view'] }), alC.list);
router.get('/activity-logs/action-types',auth.can('log.view', { perms: ['log.view'] }), alC.listActionTypes);
// 🗑 Xóa lịch sử của 1 người (có sao lưu) / khôi phục — chỉ Admin
router.get ('/admin/activity-logs/purge-preview',        auth(['admin']), alC.purgePreview);
router.post('/admin/activity-logs/purge',                auth(['admin']), alC.purge);
router.post('/admin/activity-logs/purge-rows',           auth(['admin']), alC.purgeRows);
router.get ('/admin/log-modes',                          auth(['admin']), alC.getLogModes);   // 🔕 chế độ ghi nhật ký từng người
router.put ('/admin/log-modes',                          auth(['admin']), alC.setLogMode);
router.get ('/admin/activity-logs/deletions',            auth(['admin']), alC.deletions);
router.post('/admin/activity-logs/deletions/:id/restore', auth(['admin']), alC.restore);

// Debug: đếm users
router.get('/debug/users', auth(['admin']), async (req, res) => {
  const db = require('../config/db');
  const [all]    = await db.query('SELECT COUNT(*) as c FROM users');
  const [active] = await db.query('SELECT COUNT(*) as c FROM users WHERE is_active=1');
  const [rows]   = await db.query('SELECT id,username,full_name,is_active FROM users LIMIT 20');
  res.json({ total: all[0].c, active: active[0].c, rows });
});

module.exports = router;