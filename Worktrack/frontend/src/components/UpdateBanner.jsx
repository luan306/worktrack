// Thanh nhỏ góc dưới "Đã có phiên bản mới · Tải lại" — hiện khi server vừa được cập nhật (lib/appVersion.js).
// Không bắt buộc bấm: lần chuyển trang kế tiếp app tự tải lại bản mới.
import { useTranslation } from 'react-i18next';
import { useAppVersion, reloadForUpdate } from '../lib/appVersion';

export default function UpdateBanner() {
  const { t } = useTranslation();
  const stale = useAppVersion((s) => s.stale);
  if (!stale) return null;
  return (
    <div role="status"
      style={{ position: 'fixed', left: 16, bottom: 16, zIndex: 450, display: 'flex', alignItems: 'center', gap: 10,
        padding: '9px 10px 9px 14px', borderRadius: 12, background: 'var(--wt-surface)', border: '1px solid var(--wt-line)',
        boxShadow: '0 12px 32px rgba(15,23,41,.2)', fontSize: 12.5, color: 'var(--wt-ink)', maxWidth: 'calc(100vw - 32px)' }}>
      <span>✨ {t('update_ready', 'Đã có phiên bản mới của web')}</span>
      <button type="button" onClick={() => { try { sessionStorage.removeItem('wt_reload_at'); } catch { /* bỏ qua */ } reloadForUpdate(); }}
        style={{ padding: '5px 12px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg, #3654ff, #2440d6)',
          color: '#fff', fontSize: 12, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
        {t('update_reload', 'Tải lại')}
      </button>
    </div>
  );
}
