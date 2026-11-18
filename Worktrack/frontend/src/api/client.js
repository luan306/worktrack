import axios from 'axios';
import i18n from '../i18n';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

const api = axios.create({
  baseURL: BASE,
  timeout: 10000,
});

// ── Cache GET responses (TTL 30s) ──
const cache = new Map();
const TTL = 30_000;

function cacheKey(cfg) {
  return `${cfg.url}?${new URLSearchParams(cfg.params||{}).toString()}`;
}

api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('access_token');
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

api.interceptors.response.use(
  res => {
    // Cache GET (trừ file tải về / gọi với { cache: false })
    if (res.config.method === 'get' && res.config.cache !== false && !res.config.responseType) {
      cache.set(cacheKey(res.config), { data: res.data, ts: Date.now() });
    }
    // Clear cache on mutations
    if (['post','put','patch','delete'].includes(res.config.method)) {
      cache.clear();
    }
    return res;
  },
  async err => {
    const orig = err.config;
    // Máy chủ đang khởi động lại (cập nhật bản mới / sự cố thoáng qua): chỉ THỬ LẠI lệnh đọc (GET) — gọi lại
    // không làm đổi dữ liệu. Lệnh ghi (lưu, xóa…) KHÔNG tự gửi lại (có thể bị ghi 2 lần) → báo người dùng thử lại.
    if (shouldRetry(err)) {
      orig._tries = (orig._tries || 0) + 1;
      await new Promise(r => setTimeout(r, RETRY_DELAYS[orig._tries - 1] + Math.random() * 400));
      return api(orig);
    }
    await friendlyError(err);
    // 401 của chính API đăng nhập = sai mật khẩu, không phải token hết hạn
    if (/\/auth\/(login|refresh)$/.test(orig?.url || '')) return Promise.reject(err);
    if (err.response?.status !== 401 || orig._retry) return Promise.reject(err);
    if (refreshing) {
      return new Promise((res, rej) => queue.push({ resolve: res, reject: rej }))
        .then(t => { orig.headers.Authorization = `Bearer ${t}`; return api(orig); });
    }
    orig._retry = true; refreshing = true;
    try {
      const rt = localStorage.getItem('refresh_token');
      const { data } = await axios.post(`${BASE}/auth/refresh`, { refresh_token: rt });
      const { access_token, refresh_token } = data.data;
      localStorage.setItem('access_token', access_token);
      localStorage.setItem('refresh_token', refresh_token);
      flush(null, access_token);
      orig.headers.Authorization = `Bearer ${access_token}`;
      return api(orig);
    } catch (e) {
      flush(e, null);
      // máy chủ đang cập nhật / mất mạng → KHÔNG đăng xuất (token vẫn còn dùng lại được khi máy chủ lên)
      if (serverUnavailable(e)) return Promise.reject(e);
      localStorage.clear();
      window.location.href = '/login';
      return Promise.reject(e);
    } finally { refreshing = false; }
  }
);

// Máy chủ chưa trả lời được: mất kết nối hẳn, hoặc nginx báo 502/503/504 lúc backend đang khởi động lại
const RESTARTING = new Set([502, 503, 504]);
const RETRY_DELAYS = [600, 1500, 3000]; // ~5 giây — đủ cho backend khởi động lại khi cập nhật
const serverUnavailable = (err) => (!err.response && err.code !== 'ECONNABORTED' && !axios.isCancel(err)) || RESTARTING.has(err.response?.status);
const shouldRetry = (err) => {
  const cfg = err.config;
  return !!cfg && (cfg.method || 'get') === 'get' && cfg.retry !== false
    && (cfg._tries || 0) < RETRY_DELAYS.length && serverUnavailable(err);
};

// Thông báo lỗi dễ hiểu cho mọi trang (các trang hiện e.response.data.message || e.message)
//  - file tải về (responseType blob): đọc nội dung JSON lỗi của server
//  - 403 không có quyền: thêm "Vui lòng liên hệ Admin" (trừ bắt đổi mật khẩu — có màn hình riêng)
async function friendlyError(err) {
  const res = err.response;
  if (serverUnavailable(err) && (!res || RESTARTING.has(res.status))) {
    // trang lỗi HTML của nginx không phải lời nhắn đọc được → thay bằng câu dễ hiểu
    const msg = i18n.t('err_server_restarting', 'Máy chủ đang cập nhật hoặc tạm thời không phản hồi — vui lòng thử lại sau vài giây.');
    if (res) res.data = { success: false, message: msg };
    err.message = msg;
    return;
  }
  if (!res) return;
  if (typeof Blob !== 'undefined' && res.data instanceof Blob) {
    try { res.data = JSON.parse(await res.data.text()); } catch { res.data = {}; }
  }
  if (res.status !== 403 || res.data?.code === 'PASSWORD_CHANGE_REQUIRED') return;
  const raw = res.data?.message;
  const base = !raw || raw === 'Forbidden' ? i18n.t('err_no_permission') : raw.replace(/[.\s]+$/, '');
  const msg = /liên hệ|contact|連絡/i.test(base) ? base : `${base}. ${i18n.t('err_contact_admin')}`;
  res.data = { ...(res.data || {}), message: msg };
  err.message = msg;
}

// Wrap get để dùng cache
const _get = api.get.bind(api);
api.get = (url, cfg = {}) => {
  if (cfg.cache === false || cfg.responseType) return _get(url, cfg);
  const key = `${url}?${new URLSearchParams(cfg.params||{}).toString()}`;
  const hit = cache.get(key);
  if (hit) {
    // Return cached as promise
    if (Date.now() - hit.ts < TTL) return Promise.resolve({ data: hit.data, config: { method: 'get', url, ...cfg } });
    cache.delete(key); // hết hạn → bỏ luôn, không giữ trong bộ nhớ
  }
  return _get(url, cfg);
};

// Tải 1 file từ API về máy (Excel, CSV...) — lấy tên file từ Content-Disposition nếu có
export async function downloadFile(url, { params, fallbackName = 'download', timeout = 120000 } = {}) {
  let r;
  try { r = await api.get(url, { params, responseType: 'blob', timeout }); }
  catch (e) {
    // không có quyền → đã có thông báo "liên hệ Admin"; lỗi khác (mạng, server) → báo chung
    if (e.response?.status !== 403) {
      const why = e.response?.data?.message;
      const msg = `${i18n.t('err_download_failed')}${why ? ` (${why})` : ''}. ${i18n.t('err_retry_or_admin')}`;
      if (e.response) e.response.data = { ...(e.response.data || {}), message: msg };
      e.message = msg;
    }
    throw e;
  }
  const name = /filename="?([^"]+)"?/.exec(r.headers?.['content-disposition'] || '')?.[1] || fallbackName;
  const href = URL.createObjectURL(new Blob([r.data]));
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

// Prefetch helper — gọi trước khi cần
api.prefetch = (url, cfg = {}) => {
  const key = `${url}?${new URLSearchParams(cfg.params||{}).toString()}`;
  const hit = cache.get(key);
  if (!hit || Date.now() - hit.ts > TTL) {
    _get(url, cfg).catch(() => {});
  }
};

export const clearApiCache = () => cache.clear();

let refreshing = false;
let queue = [];
const flush = (err, token) => { queue.forEach(p => err ? p.reject(err) : p.resolve(token)); queue = []; };

export default api;