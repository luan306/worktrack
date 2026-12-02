import { create } from 'zustand';
import api from '../api/client';

const useAuth = create((set, get) => ({
  user: null,
  loading: true,
  authenticated: false,
  permVersion: 0,       // tăng khi quyền của MÌNH thật sự đổi → Layout tải lại trang đang mở (dữ liệu theo phạm vi mới)
  serverWaiting: false, // mở / tải lại trang lúc máy chủ chưa trả lời (đang cập nhật…) → màn chờ ghi rõ lý do

  login: async (username, password) => {
    const { data } = await api.post('/auth/login', { username, password });
    const { access_token, refresh_token, user } = data.data;
    localStorage.setItem('access_token', access_token);
    localStorage.setItem('refresh_token', refresh_token);
    // API đăng nhập chỉ trả thông tin cơ bản, KHÔNG có danh sách quyền / tính năng → lấy đủ từ /auth/me
    // (trước đây đăng nhập xong không thấy nút "Tạo CV"… phải F5 mới có)
    let full = user;
    try { full = (await api.get('/auth/me', { cache: false })).data.data; } catch { /* lỗi mạng → tạm dùng bản cơ bản */ }
    set({ user: full, authenticated: true, loading: false, serverWaiting: false });
    return full;
  },

  logout: async () => {
    try {
      await api.post('/auth/logout', { refresh_token: localStorage.getItem('refresh_token') });
    } catch (_) {}
    localStorage.clear();
    set({ user: null, authenticated: false });
  },

  // ⚠️ Chỉ ĐĂNG XUẤT khi máy chủ thật sự từ chối phiên (401 / 403 — token hỏng / tài khoản bị khóa).
  // Máy chủ chưa trả lời (đang cập nhật, mất mạng, 502…) → GIỮ đăng nhập, thử lại sau vài giây.
  // Trước đây lỗi gì cũng xóa sạch đăng nhập → ai bấm F5 đúng lúc đang cập nhật là bị đăng xuất.
  fetchMe: async () => {
    if (!localStorage.getItem('access_token')) return set({ loading: false, serverWaiting: false });
    try {
      const { data } = await api.get('/auth/me', { cache: false });
      set({ user: data.data, authenticated: true, loading: false, serverWaiting: false });
    } catch (e) {
      const status = e?.response?.status;
      if (status === 401 || status === 403) {
        localStorage.clear();
        return set({ user: null, authenticated: false, loading: false, serverWaiting: false });
      }
      set({ serverWaiting: true }); // vẫn loading — màn chờ đổi lời báo
      setTimeout(() => get().fetchMe(), 3000 + Math.random() * 2000);
    }
  },

  // Quyền theo trang Phân quyền (Admin luôn có hết) — server vẫn kiểm tra lại
  hasPerm: (...keys) => {
    const user = get().user;
    if (!user) return false;
    return user.role === 'admin' || keys.some(k => user.permissions?.includes(k));
  },
  // Admin vừa đổi phân quyền → tải lại quyền của mình (không dùng cache 30s của api.get)
  refreshMe: async () => {
    try {
      const { data } = await api.get('/auth/me', { cache: false });
      const sig = (u) => u && [u.role, (u.permissions || []).slice().sort().join(','), u.access_sig ?? ''].join('#');
      const changed = sig(get().user) !== sig(data.data);
      set((st) => ({ user: data.data, permVersion: changed ? st.permVersion + 1 : st.permVersion }));
    } catch { /* giữ nguyên */ }
  },

  can: (...roles) => {
    const user = get().user;
    if (!user) return false;
    return roles.includes(user.role);
  },

  isLeaderOf: (gid) => {
    const user = get().user;
    if (!user) return false;
    return user.groups?.some(g => g.id === gid && g.is_leader) || false;
  },
}));

export default useAuth;