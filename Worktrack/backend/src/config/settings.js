// Cài đặt hệ thống do Admin bật / tắt (trang Quản trị → Thông báo). Bảng nhỏ → giữ trong RAM, đọc đồng bộ.
// Mặc định là công tắc bật / tắt; mục có type: 'number' là con số (min…max) — đọc bằng num(key).
const db = require('./db');

// key → { group, label, desc, default }
const CATALOG = [
  { key: 'profile.avatar_upload', group: 'Hồ sơ', label: 'Cho phép tự đổi ảnh đại diện',
    desc: 'Mọi người tải ảnh của mình lên ở trang Cài đặt (hồ sơ). TẮT → ẩn nút đổi ảnh, ai đã có ảnh vẫn giữ (Admin vẫn xóa được ở Quản lý User).', default: true },
  { key: 'request.assign_roles', group: 'Công việc yêu cầu', label: 'Người tạo CV được chọn ai làm CHÍNH, ai HỖ TRỢ',
    desc: 'Leader / Manager / Trợ lý Leader khi tạo hoặc giao CV tự chọn người làm chính và người hỗ trợ (đổi được sau). TẮT → không chọn được: người được giao đầu tiên tự làm chính, người thêm sau là hỗ trợ (riêng Admin vẫn đổi được).', default: true },
  { key: 'request.multi_main', group: 'Công việc yêu cầu', label: 'Cho phép NHIỀU người làm CHÍNH trong 1 CV',
    desc: 'BẬT → chọn được nhiều người làm chính (vẫn phải có ít nhất 1 người chính). TẮT → mỗi CV chỉ 1 người chính: chọn người khác làm chính thì người cũ tự chuyển sang hỗ trợ. CV đang có nhiều người chính vẫn giữ nguyên khi tắt.', default: true },
  { key: 'request.archive_days', type: 'number', min: 1, max: 365, unit: 'ngày', group: 'Công việc yêu cầu', label: 'Tự lưu trữ CV hoàn thành sau',
    desc: 'Tính từ lúc Manager DUYỆT hoàn thành (không phải lúc nhân viên nộp; CV đã duyệt trước bản cập nhật này vẫn tính theo giờ nộp như trước). Quá số ngày này CV tự chuyển sang Lưu trữ: ẩn khỏi danh sách CV cho gọn, nhưng điểm vẫn tính trên Bảng điều khiển và Admin vẫn tìm / sửa được ở Quản trị → Sửa CV. Máy chủ kiểm tra mỗi giờ.', default: 6 },
  { key: 'request.max_score', type: 'number', min: 1, max: 100, default: 10, unit: 'điểm', group: 'Công việc yêu cầu', label: 'Điểm tối đa của CV yêu cầu (Rating score)',
    desc: 'Điểm dự kiến và điểm chấm (chung hoặc từng người) không được vượt quá số này. CV đã có điểm cao hơn giữ nguyên cho đến khi bấm nút "Đưa về điểm tối đa" bên dưới.' },
  // ĐÃ CHUYỂN sang Quản trị → 🔀 Quy trình (chỉ còn dùng làm giá trị ban đầu khi quy trình chưa lưu lần nào)
  { key: 'daily.manager_after_leader', hidden: true, group: 'CV Hằng ngày', label: 'Manager chỉ thấy CV hằng ngày SAU KHI Leader đã chấm',
    desc: 'Ngày nào Leader chưa chấm → Manager chỉ thấy "⏳ Chờ Leader chấm", chưa xem nội dung, chưa chấm được, không tính vào "Chờ chấm" và không nhận nhắc / báo ngay. Leader chấm xong là hiện ngay. Người không có Leader trong nhóm (vd. chính các Leader) → Manager vẫn xem và chấm như bình thường.', default: false },
  { key: 'access.shadow', group: 'Phân quyền mới', label: 'So sánh song song bộ phân quyền mới (không ảnh hưởng người dùng)',
    desc: 'Bộ phân quyền mới chạy NGẦM bên cạnh hệ thống cũ: hệ thống cũ vẫn quyết định, bộ mới chỉ so kết quả và ghi lại chỗ khác nhau (xem ở tab 🧭 Quyền mới). TẮT → ngừng so sánh.', default: true },
  { key: 'notif.leader_unscored', label: 'Nhắc Leader chấm điểm hằng ngày (8:00 sáng T2–T6)',
    desc: 'Leader nhận 1 thông báo gộp: còn bao nhiêu ngày công việc của người cùng nhóm chưa chấm.', default: true },
  { key: 'notif.manager_group', label: 'Manager có nhóm riêng: nhận nhắc chờ chấm như Leader',
    desc: 'Manager có nhân viên trong nhóm mình → có chấm đỏ đếm "Chờ chấm" trên menu CV Hằng ngày + nhận nhắc 8:00 (chỉ tính người trong nhóm của Manager đó).', default: false },
  { key: 'notif.entry_instant', label: 'Báo ngay khi nhân viên ghi công việc hằng ngày',
    desc: 'Người chấm của nhóm (Leader; cả Manager nếu bật mục trên) nhận thông báo ngay — mỗi nhân viên tối đa 1 thông báo / ngày để chuông không bị ngập.', default: false },
  { key: 'notif.staff_missing', label: 'Nhắc nhân viên chưa ghi công việc (8:00 sáng T2–T6)',
    desc: 'Ai chưa ghi việc ngày làm việc trước đó (không nghỉ) sẽ được nhắc ghi bù.', default: true },
  { key: 'notif.daily_review', label: 'Nhắc Manager duyệt điểm CV hằng ngày (8:00 sáng T2–T6)',
    desc: 'Chỉ khi quy trình CV hằng ngày có bước "Manager phải bấm Duyệt" (Quản trị → 🔀 Quy trình): Manager nhận 1 thông báo gộp số ngày Leader đã chấm đang chờ duyệt.', default: true },
  { key: 'notif.manager_reviewing', label: 'Nhắc Manager duyệt CV yêu cầu (8:00 sáng T2–T6)',
    desc: 'Manager nhận nhắc khi còn CV đang chờ Manager duyệt lần cuối.', default: true },
];
const KEYS = new Set(CATALOG.map(c => c.key));
const DEFAULTS = Object.fromEntries(CATALOG.map(c => [c.key, c.default]));

let values = new Map();

async function reload() {
  const [rows] = await db.query('SELECT k, v FROM app_settings');
  values = new Map(rows.map(r => [r.k, r.v]));
}
async function init() {
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS app_settings (
        k VARCHAR(64) NOT NULL PRIMARY KEY, v VARCHAR(255) NOT NULL,
        updated_by INT NULL, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await reload();
  } catch (e) { console.error('[settings] lỗi khởi tạo (dùng mặc định):', e.message); }
}
setInterval(() => reload().catch(() => {}), 60 * 1000).unref();

const metaOf = (key) => CATALOG.find(c => c.key === key);
// con số (type: 'number'): giá trị đã lưu nằm ngoài khoảng cho phép → dùng mặc định
function num(key) {
  const m = metaOf(key); const v = Number(values.get(key));
  return values.has(key) && Number.isInteger(v) && v >= m.min && v <= m.max ? v : m.default;
}
// bật / tắt (boolean)
function on(key) {
  const v = values.get(key);
  return v === undefined ? !!DEFAULTS[key] : v === '1';
}
async function set(key, value, actorId) {
  await db.query(`INSERT INTO app_settings (k, v, updated_by) VALUES (?,?,?)
                    ON DUPLICATE KEY UPDATE v=VALUES(v), updated_by=VALUES(updated_by)`,
    [key, metaOf(key)?.type === 'number' ? String(value) : value ? '1' : '0', actorId]);
  await reload();
}
const list = () => CATALOG.filter(c => !c.hidden).map(c => ({ group: 'Thông báo', ...c, value: c.type === 'number' ? num(c.key) : on(c.key), is_default: !values.has(c.key) }));

module.exports = { CATALOG, KEYS, init, reload, on, num, set, list, metaOf };
