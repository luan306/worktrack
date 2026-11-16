// 🔄 Cập nhật web không làm phiền người đang dùng
//
// Mỗi lần build có 1 mã phiên bản (vite.config.js → __APP_BUILD__ trong code + /version.json trên server).
// Tab đang mở định kỳ so 2 mã: khác nhau = vừa có bản mới →
//   - hiện thanh nhỏ "Đã có bản mới · Tải lại" (components/UpdateBanner.jsx)
//   - tự tải lại ở lần CHUYỂN TRANG kế tiếp (lúc đó người dùng đang rời trang, không mất gì đang gõ dở)
// Ngoài ra: tab cũ đi tìm file JS của bản cũ (đã bị xóa khỏi server) → lỗi tải file → tải lại 1 lần để lấy bản mới
// (chặn vòng lặp: đã tự tải lại trong 30s gần đây thì thôi, chỉ báo lỗi).
//
// Khi nào kiểm tra: mỗi 5 phút · khi quay lại tab · sau khi nối lại realtime (máy chủ vừa khởi động lại = rất
// có thể vừa cập nhật; hẹn ngẫu nhiên vài giây để hàng trăm tab không cùng gọi 1 lúc).
/* global __APP_BUILD__ */
import { create } from 'zustand';

export const APP_BUILD = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev';
const ENABLED = !import.meta.env.DEV; // dev server không có version.json
const CHECK_EVERY = 5 * 60 * 1000;
const RELOAD_GUARD_KEY = 'wt_reload_at';
const RELOAD_GUARD_MS = 30 * 1000;

export const useAppVersion = create(() => ({ stale: false }));

let checking = null;
export function checkVersion() {
  if (!ENABLED || useAppVersion.getState().stale) return Promise.resolve(useAppVersion.getState().stale);
  checking ||= fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((v) => {
      const stale = !!v?.build && v.build !== APP_BUILD;
      if (stale) useAppVersion.setState({ stale: true });
      return stale;
    })
    .catch(() => false) // máy chủ đang khởi động lại / mất mạng → lần sau kiểm tiếp
    .finally(() => { checking = null; });
  return checking;
}

// Tải lại để lấy bản mới — chặn vòng lặp tải lại liên tục
export function reloadForUpdate(url) {
  let last = 0;
  try { last = +sessionStorage.getItem(RELOAD_GUARD_KEY) || 0; } catch { /* chế độ riêng tư */ }
  if (Date.now() - last < RELOAD_GUARD_MS) return false;
  try { sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now())); } catch { /* bỏ qua */ }
  if (url) window.location.assign(url); else window.location.reload();
  return true;
}

// Lỗi do file JS của bản cũ không còn trên server (sau khi cập nhật)
export const isChunkLoadError = (e) =>
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError/i
    .test(String(e?.message || e));

let started = false;
export function startVersionWatch(socket) {
  if (started || !ENABLED) return;
  started = true;
  setInterval(checkVersion, CHECK_EVERY);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
  socket?.io?.on('reconnect', () => setTimeout(checkVersion, 1000 + Math.random() * 4000));
  // Vite báo không tải được file phụ của 1 trang (bản cũ đã bị xóa) → tải lại lấy bản mới
  window.addEventListener('vite:preloadError', (ev) => { if (reloadForUpdate()) ev.preventDefault(); });
}
