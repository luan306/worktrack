// 📡 Cập nhật danh sách CV theo realtime — TỪNG PHẦN thay vì tải lại cả danh sách.
//
// Trước: 1 CV đổi → server báo mọi người → MỖI người tải lại TOÀN BỘ danh sách (đông người + nhiều CV = rất nặng).
// Giờ:   chỉ hỏi lại đúng các CV vừa đổi, CÙNG bộ lọc của trang (GET /requests?…&ids=1,2):
//          có trong kết quả  → thay / thêm dòng đó
//          không có          → gỡ khỏi danh sách (bị xóa, hoặc đổi trạng thái không còn thuộc trang này)
//        Lọc do MÁY CHỦ làm bằng đúng điều kiện cũ → kết quả y như tải lại toàn bộ.
// Tải lại toàn bộ khi: vừa nối lại sau rớt mạng (có thể đã lỡ sự kiện), sự kiện không rõ CV nào, hoặc quá nhiều CV đổi.
import api from '../api/client';

const MAX_PATCH = 50;

// Thứ tự giống máy chủ: mới tạo trước
const byNewest = (a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id;

export function mergeRows(list, rows, ids) {
  const drop = new Set(ids.map(Number));
  const kept = list.filter((t) => !drop.has(t.id));
  return [...kept, ...rows].sort(byNewest);
}

// events: mảng sự kiện onRealtime gom được ({ taskId, action } | undefined khi nối lại)
// trả về { full: true } → trang tự tải lại toàn bộ · { ids, rows } → gọi mergeRows
export async function fetchChanged(events, params = {}) {
  if (!events?.length || events.some((e) => !e?.taskId)) return { full: true };
  const ids = [...new Set(events.map((e) => +e.taskId))];
  if (ids.length > MAX_PATCH) return { full: true };
  try {
    const { data } = await api.get('/requests', { params: { ...params, ids: ids.join(',') }, cache: false });
    return { ids, rows: data.data || [] };
  } catch {
    return { full: true };
  }
}
