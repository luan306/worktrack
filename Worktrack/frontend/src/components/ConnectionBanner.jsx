// Thanh báo trạng thái kết nối nổi phía trên màn hình:
//   🔄 Hệ thống đang cập nhật   — máy chủ báo trước khi tắt để cập nhật (server.js → 'server:updating')
//   🔌 Mất kết nối tới máy chủ  — rớt mà không được báo trước (sự cố, mạng nội bộ…)
//   📡 Mất kết nối mạng          — máy người dùng mất mạng
//   ✅ Đã cập nhật xong / Đã kết nối lại — nối lại được (hiện vài giây)
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/client';
import { getSocket } from '../lib/socket';
import { checkVersion } from '../lib/appVersion';

const SERVER_GRACE_MS = 4000; // socket rớt chớp nhoáng (đổi wifi, server khởi động lại nhanh) thì không báo
const BACK_SHOW_MS = 3000;
const DONE_SHOW_MS = 5000;
// Đang cập nhật quá lâu (thường chỉ vài giây – 1 phút) → coi như sự cố, báo "mất kết nối" như thường
const UPDATING_MAX_MS = 3 * 60 * 1000;
// Lưu mốc "đang cập nhật" để người dùng tải lại trang giữa chừng vẫn thấy đúng lời báo
const UPDATING_KEY = 'wt_updating_at';
const readUpdatingAt = () => { try { return +sessionStorage.getItem(UPDATING_KEY) || 0; } catch { return 0; } };
const writeUpdatingAt = (v) => { try { if (v) sessionStorage.setItem(UPDATING_KEY, String(v)); else sessionStorage.removeItem(UPDATING_KEY); } catch { /* chế độ riêng tư */ } };

export default function ConnectionBanner() {
  const { t } = useTranslation();
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [serverDown, setServerDown] = useState(false);
  const [updating, setUpdating] = useState(() => Date.now() - readUpdatingAt() < UPDATING_MAX_MS);
  const [back, setBack] = useState(null); // null | 'back' | 'updated' — vừa nối lại → hiện lời báo ngắn

  useEffect(() => {
    const s = getSocket();
    let graceTimer = null, backTimer = null, updTimer = null, wasDown = !navigator.onLine;
    const showBack = (kind = 'back') => {
      if (!wasDown && kind === 'back') return;
      wasDown = false;
      setBack(kind);
      clearTimeout(backTimer);
      backTimer = setTimeout(() => setBack(null), kind === 'updated' ? DONE_SHOW_MS : BACK_SHOW_MS);
    };
    const stopUpdating = () => { clearTimeout(updTimer); writeUpdatingAt(0); setUpdating(false); };
    // quá lâu chưa lên lại → thôi báo "đang cập nhật", để hiện "mất kết nối"
    const armUpdatingTimeout = (since) => {
      clearTimeout(updTimer);
      updTimer = setTimeout(() => { stopUpdating(); if (!s.connected) setServerDown(true); }, Math.max(0, UPDATING_MAX_MS - (Date.now() - since)));
    };
    const onUpdating = (p) => {
      const at = p?.at || Date.now();
      writeUpdatingAt(at); setBack(null); setUpdating(true); wasDown = true;
      armUpdatingTimeout(at);
    };
    const onOffline = () => { wasDown = true; setBack(null); setOffline(true); };
    const onOnline = () => { setOffline(false); if (s.connected) showBack(); };
    // Đếm 4s MỘT lần kể từ lúc rớt — các lần thử nối lại thất bại sau đó (1–5s / lần) không được đếm lại từ đầu,
    // nếu không 4s không bao giờ trôi hết và thanh "mất kết nối" không bao giờ hiện (lỗi cũ)
    const onDisconnect = () => {
      if (graceTimer) return;
      graceTimer = setTimeout(() => { graceTimer = null; wasDown = true; setBack(null); setServerDown(true); }, SERVER_GRACE_MS);
    };
    const clearGrace = () => { clearTimeout(graceTimer); graceTimer = null; };
    // Máy chủ TỪ CHỐI phiên (token hết hạn sau khi máy ngủ lâu...) không phải là mất kết nối
    let lastRenew = 0;
    const onConnectError = (err) => {
      if (err?.type === 'TransportError' || err?.message === 'timeout') return onDisconnect();
      clearGrace(); // tới được máy chủ rồi → không phải mất kết nối
      if (Date.now() - lastRenew > 30000) { lastRenew = Date.now(); api.get('/auth/me', { cache: false }).catch(() => {}); }
    };
    const onConnect = () => {
      clearGrace(); setServerDown(false);
      if (readUpdatingAt()) {
        // vừa cập nhật xong → báo + kiểm tra ngay có bản giao diện mới không (hiện "✨ Đã có phiên bản mới")
        stopUpdating(); showBack('updated');
        setTimeout(() => checkVersion(), 1500 + Math.random() * 2500);
      } else if (navigator.onLine) showBack();
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    s.on('server:updating', onUpdating);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', onConnectError);
    s.on('connect', onConnect);
    if (readUpdatingAt()) { wasDown = true; armUpdatingTimeout(readUpdatingAt()); }
    if (s.connected) { if (readUpdatingAt()) onConnect(); } else onDisconnect(); // mở trang lúc máy chủ đang không tới được
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      s.off('server:updating', onUpdating);
      s.off('disconnect', onDisconnect);
      s.off('connect_error', onConnectError);
      s.off('connect', onConnect);
      clearTimeout(graceTimer); clearTimeout(backTimer); clearTimeout(updTimer);
    };
  }, []);

  const down = offline || serverDown || updating;
  if (!down && !back) return null;
  const look = offline
    ? { bg: '#b42318', icon: '📡', text: t('conn_offline', 'Mất kết nối mạng — đang chờ có mạng lại…') }
    : updating
      ? { bg: '#3654ff', icon: '🔄', text: t('conn_updating', 'Hệ thống đang cập nhật phiên bản mới — vui lòng chờ vài giây, không cần tải lại trang…') }
      : serverDown
        ? { bg: '#b42318', icon: '🔌', text: t('conn_server', 'Mất kết nối tới máy chủ — đang thử kết nối lại…') }
        : back === 'updated'
          ? { bg: '#067647', icon: '✅', text: t('conn_updated', 'Đã cập nhật xong — bạn có thể tiếp tục làm việc') }
          : { bg: '#067647', icon: '✅', text: t('conn_back', 'Đã kết nối lại') };
  return (
    <div role="status" aria-live="polite" style={{
      position: 'fixed', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 1000, maxWidth: 'calc(100vw - 24px)',
      display: 'flex', alignItems: 'center', gap: 9, padding: '9px 16px', borderRadius: 999,
      background: look.bg, color: '#fff', fontSize: 13, fontWeight: 700, lineHeight: 1.35,
      boxShadow: '0 8px 24px rgba(15,23,41,.28)', fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    }}>
      <span className={updating && !offline ? 'wt-conn-spin' : undefined} style={{ fontSize: 15, display: 'inline-block' }}>{look.icon}</span>
      <span>{look.text}</span>
      {down && <span className="wt-conn-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: '#fff', flexShrink: 0 }} />}
      <style>{`
        @keyframes wtConnPulse { 0%,100% { opacity: 1; } 50% { opacity: .25; } }
        @keyframes wtConnSpin { to { transform: rotate(360deg); } }
        .wt-conn-dot { animation: wtConnPulse 1.2s ease-in-out infinite; }
        .wt-conn-spin { animation: wtConnSpin 1.6s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .wt-conn-dot, .wt-conn-spin { animation: none; } }
      `}</style>
    </div>
  );
}
