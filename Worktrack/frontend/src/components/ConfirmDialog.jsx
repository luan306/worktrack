// Hộp hỏi xác nhận theo giao diện app (thay cho window.confirm của trình duyệt) — gọi từ bất kỳ đâu:
//   import { confirmDialog } from '../components/ConfirmDialog';
//   if (!(await confirmDialog({ title, text, kind: 'primary' | 'warning' | 'danger', confirmLabel, icon, details }))) return;
//     - title   : câu hỏi chính (đậm)          - text   : giải thích thêm (có thể nhiều dòng, '\n')
//     - details : [[nhãn, giá trị], …] hiện thành khung tóm tắt (vd tên CV)
//     - kind    : màu nút xác nhận — danger cho xóa / không hoàn tác được
//   Trả về Promise<boolean>. Enter = xác nhận · Esc / bấm ra ngoài = hủy.
// Vẽ 1 lần trong Layout: <ConfirmHost />  (chưa có host — vd trang đăng nhập — thì tự dùng window.confirm)
import { useEffect, useRef, useState } from 'react';
import i18n from '../i18n';

let open = null;
export function confirmDialog(opts) {
  const o = typeof opts === 'string' ? { title: opts } : opts || {};
  if (!open) return Promise.resolve(window.confirm([o.title, o.text].filter(Boolean).join('\n\n')));
  return new Promise((resolve) => open({ ...o, resolve }));
}

const KIND = {
  primary: { color: '#3654ff', deep: '#2440d6', soft: 'var(--wt-tint-primary)', icon: '❓' },
  warning: { color: '#f59e0b', deep: '#d97706', soft: 'var(--wt-tint-warning)', icon: '⚠️' },
  danger:  { color: '#e5384d', deep: '#c81e36', soft: 'var(--wt-tint-danger)',  icon: '🗑️' },
  success: { color: '#17b26a', deep: '#0f9157', soft: 'var(--wt-tint-success)', icon: '✅' },
};

function Dialog({ d, onClose }) {
  const k = KIND[d.kind] || KIND.primary;
  const okRef = useRef(null);
  useEffect(() => {
    okRef.current?.focus();
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(false); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onClose(true); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  const tr = (key, def) => i18n.t(key, { defaultValue: def });
  return (
    <div role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose(false)}
      style={{ position: 'fixed', inset: 0, zIndex: 600, background: 'rgba(15,23,41,.45)', backdropFilter: 'blur(2px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, animation: 'wtCfFade .15s ease-out' }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="wt-cf-title"
        style={{ width: 'min(440px, 100%)', background: 'var(--wt-surface)', borderRadius: 16, border: '1px solid var(--wt-line)',
          boxShadow: '0 24px 60px rgba(15,23,41,.32)', overflow: 'hidden', animation: 'wtCfIn .18s ease-out' }}>
        <div style={{ height: 4, background: `linear-gradient(90deg, ${k.color}, ${k.deep})` }} />
        <div style={{ display: 'flex', gap: 14, padding: '20px 20px 16px' }}>
          <span style={{ width: 42, height: 42, borderRadius: 12, background: k.soft, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>
            {d.icon || k.icon}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div id="wt-cf-title" style={{ fontWeight: 800, fontSize: 15, color: 'var(--wt-ink)', lineHeight: 1.4, overflowWrap: 'anywhere' }}>{d.title}</div>
            {d.details?.length > 0 && (
              <div style={{ marginTop: 10, padding: '9px 11px', borderRadius: 10, background: 'var(--wt-surface-2)', border: '1px solid var(--wt-line)',
                display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 10, rowGap: 4, fontSize: 12.5 }}>
                {d.details.map(([label, value], i) => [
                  <span key={i + 'l'} style={{ color: 'var(--wt-text-3)', whiteSpace: 'nowrap' }}>{label}</span>,
                  <span key={i + 'v'} style={{ color: 'var(--wt-ink)', fontWeight: 700, overflowWrap: 'anywhere' }}>{value}</span>,
                ])}
              </div>
            )}
            {d.text && <div style={{ marginTop: 10, fontSize: 12.5, color: 'var(--wt-text-2)', lineHeight: 1.6, whiteSpace: 'pre-line' }}>{d.text}</div>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '12px 20px 16px' }}>
          <button type="button" onClick={() => onClose(false)}
            style={{ padding: '8px 16px', borderRadius: 10, border: '1.5px solid var(--wt-line)', background: 'var(--wt-surface)', color: 'var(--wt-text-2)', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {d.cancelLabel || tr('cancel', 'Hủy')}
          </button>
          <button type="button" ref={okRef} onClick={() => onClose(true)} className="wt-cf-ok"
            style={{ '--cf-ring': `${k.color}55`,  padding: '8px 18px', borderRadius: 10, border: 'none', background: `linear-gradient(135deg, ${k.color}, ${k.deep})`, color: '#fff', fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit',
              boxShadow: `0 6px 16px ${k.color}40` }}>
            {d.confirmLabel || tr('confirm', 'Đồng ý')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmHost() {
  const [d, setD] = useState(null);
  useEffect(() => {
    // đang mở 1 hộp mà có lời hỏi mới → hộp cũ coi như Hủy (không treo Promise)
    open = (next) => setD((cur) => { cur?.resolve(false); return next; });
    return () => { open = null; };
  }, []);
  if (!d) return null;
  const close = (v) => { d.resolve(v); setD(null); };
  return (
    <>
      <style>{`@keyframes wtCfFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes wtCfIn { from { opacity: 0; transform: translateY(8px) scale(.97) } to { opacity: 1; transform: none } }
        .wt-cf-ok:focus { outline: none } .wt-cf-ok:focus-visible { outline: 3px solid var(--cf-ring); outline-offset: 2px }`}</style>
      <Dialog d={d} onClose={close} />
    </>
  );
}
