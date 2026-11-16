// components/NotificationBell.jsx
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useNotificationStore from '../store/notificationStore';

const STATUS_TKEY = {
  pending: 'req_status_pending', assigned: 'req_status_pending',
  in_progress: 'req_status_in_progress', scoring: 'req_status_scoring',
  reviewing: 'req_status_reviewing', done: 'req_status_done', cancelled: 'req_status_cancelled',
};

const TYPE_ICON = {
  request_assigned: '📨', request_status_changed: '🔄',
  request_commented: '💬', request_scored: '⭐', request_claimed: '🙋', request_recalled: '↩️',
  daily_scored: '📅', daily_score_edited: '✏️',
  request_activity: '📋',
  worklog_scored: '🗓', worklog_score_edited: '✏️', worklog_reviewed: '✅', worklog_review_reminder: '🧾',
  worklog_unscored_reminder: '⏳', worklog_missing_reminder: '📝', worklog_entry_new: '🆕',
  user_change_request: '📨', user_change_approved: '✅', user_change_rejected: '❌',
  request_review_reminder: '🧾',
};

// Thông báo cho Admin về mọi thao tác giao việc / chỉnh sửa CV (request_activity)
const FIELD_LABEL = {
  title: 'tiêu đề', description: 'mô tả', priority: 'độ ưu tiên',
  deadline: 'deadline', started_at: 'giờ bắt đầu', completed_at: 'giờ hoàn thành',
};
function activityText(p, actor, title, t) {
  const q = `"${title}"`;
  switch (p.action) {
    case 'created':    return t('notif_act_created', { actor, title, target: p.target, defaultValue: `${actor} đã tạo CV ${q}${p.target ? ` và giao cho ${p.target}` : ''}` });
    case 'assigned':   return t('notif_act_assigned', { actor, title, target: p.target, defaultValue: `${actor} đã giao CV ${q} cho ${p.target}${p.role === 'support' ? ' (hỗ trợ)' : ''}` })
      + (p.late ? ` — ⚠️ ${t('req_late_added_notif', 'thêm SAU KHI công việc đã nộp, cần xem lại trước khi chấm điểm')}` : '');
    case 'unassigned': return t('notif_act_unassigned', { actor, title, target: p.target, defaultValue: `${actor} đã gỡ ${p.target} khỏi CV ${q}` });
    case 'claimed':    return t('notif_act_claimed', { actor, title, defaultValue: `${actor} đã tự nhận CV ${q}` });
    case 'deleted':    return t('notif_act_deleted', { actor, title, defaultValue: `${actor} đã xóa CV ${q}` });
    default: {
      const parts = [];
      if (p.status) parts.push(`trạng thái → ${t(STATUS_TKEY[p.status] || p.status)}`);
      if (p.score !== undefined && p.score !== null) parts.push(`điểm ${p.score}đ`);
      if (p.fields?.length) parts.push(`sửa ${p.fields.map(f => FIELD_LABEL[f] || f).join(', ')}`);
      return t('notif_act_edited', { actor, title, changes: parts.join('; '), defaultValue: `${actor} đã cập nhật CV ${q}${parts.length ? `: ${parts.join('; ')}` : ''}` });
    }
  }
}

function NotificationText({ n, t }) {
  const p = n.payload || {};
  const actor = p.actorName || '—';
  const title = p.title || '';
  switch (n.type) {
    case 'request_assigned':       return t('notif_assigned', { actor, title });
    case 'request_status_changed': return t('notif_status_changed', { actor, title, status: t(STATUS_TKEY[p.status] || p.status) });
    case 'request_commented':      return t('notif_commented', { actor, title });
    case 'request_scored':         return t('notif_scored', { actor, title, score: p.score });
    case 'request_claimed':        return t('notif_claimed', { actor, title });
    case 'request_recalled':       return t('notif_recalled', { actor, title });
    // ⚠️ MỚI — payload của 2 loại này dùng taskName/score/oldScore/newScore
    case 'daily_scored':
      return t('notif_daily_scored', { actor, task: p.taskName, score: p.score, defaultValue: `${actor} đã chấm điểm công việc "${p.taskName}": ${p.score}đ` });
    case 'daily_score_edited':
      return t('notif_daily_score_edited', { actor, task: p.taskName, old: p.oldScore, new: p.newScore, defaultValue: `${actor} đã sửa điểm công việc "${p.taskName}": ${p.oldScore}đ → ${p.newScore}đ` });
    case 'request_activity':       return activityText(p, actor, title, t);
    // Công việc hằng ngày: chấm điểm cả ngày / sửa điểm đã chấm
    case 'worklog_scored':
      return t('notif_worklog_scored', { actor, date: p.workDate, score: p.score, defaultValue: `${actor} đã chấm điểm ngày ${p.workDate} của bạn: ${p.score}đ${p.comment ? ` — ${p.comment}` : ''}` });
    case 'worklog_review_reminder':
      return t('notif_worklog_review_reminder', { total: p.total, people: p.people, defaultValue: `Còn ${p.total} ngày CV hằng ngày (${p.people} người) Leader đã chấm, đang chờ bạn duyệt` });
    case 'worklog_reviewed':
      return t('notif_worklog_reviewed', { actor, date: p.workDate, score: p.score, name: p.targetName, defaultValue: `${actor} đã duyệt điểm ngày ${p.workDate} của ${p.targetName}: ${p.score}đ` });
    case 'worklog_score_edited':
      return t('notif_worklog_score_edited', { actor, date: p.workDate, old: p.oldScore, new: p.score, name: p.targetName, defaultValue: `${actor} đã sửa điểm ngày ${p.workDate} của ${p.targetName}: ${+p.oldScore}đ → ${p.score}đ` });
    // Nhắc việc tự động mỗi sáng (cron 08:00 T2–T6)
    case 'worklog_unscored_reminder': {
      const people = (p.people || []).map(x => `${x.name} (${x.days})`).join(', ') + (p.more ? ` +${p.more}` : '');
      return t('notif_worklog_unscored_reminder', { total: p.total, people, defaultValue: `⏳ Còn ${p.total} ngày công việc chưa chấm điểm: ${people}` });
    }
    case 'request_review_reminder': {
      const titles = (p.titles || []).map(x => `"${x}"`).join(', ') + (p.more ? ` +${p.more}` : '');
      return t('notif_request_review_reminder', { total: p.total, titles, defaultValue: `🧾 Còn ${p.total} CV chờ Manager duyệt: ${titles}` });
    }
    // Leader nhóm khác muốn đổi vai trò / khóa / chuyển nhóm tài khoản trong nhóm mình
    case 'user_change_request':
      return t('notif_user_change_request', { actor, target: p.targetName, what: p.what, defaultValue: `📨 ${actor} muốn sửa tài khoản ${p.targetName} (${p.what}) — bấm để đồng ý / từ chối` });
    case 'user_change_approved':
      return t('notif_user_change_approved', { actor, target: p.targetName, defaultValue: `✅ ${actor} đã ĐỒNG Ý yêu cầu sửa tài khoản ${p.targetName}${p.what ? `: ${p.what}` : ''}` });
    case 'user_change_rejected':
      return t('notif_user_change_rejected', { actor, target: p.targetName, defaultValue: `❌ ${actor} đã TỪ CHỐI yêu cầu sửa tài khoản ${p.targetName} (${p.what})${p.note ? ` — ${p.note}` : ''}` });
    case 'worklog_entry_new': {
      const d = (p.workDate || '').split('-').reverse().join('/');
      return t('notif_worklog_entry_new', { actor, date: d, title: p.title, defaultValue: `🆕 ${actor} đã ghi công việc ngày ${d}${p.title ? `: "${p.title}"` : ''} — chờ bạn chấm điểm` });
    }
    case 'worklog_missing_reminder':
      return t('notif_worklog_missing_reminder', { date: (p.workDate || '').split('-').reverse().join('/'), defaultValue: `📝 Bạn chưa ghi công việc ngày ${(p.workDate || '').split('-').reverse().join('/')} — bấm để ghi bù` });
    default:                       return title;
  }
}

const fmtAgo = (iso, locale) => {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return '·';
  if (m < 60) return `${m}p`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return new Date(iso).toLocaleDateString(locale);
};

export default function NotificationBell() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { items, unreadCount, fetch, fetchUnreadCount, markRead, markAllRead } = useNotificationStore();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null); // { top, left } tính từ bounding rect của nút chuông
  const btnRef = useRef();
  const panelRef = useRef();

  useEffect(() => { fetchUnreadCount(); }, []);

  // Đóng dropdown khi click ra ngoài
  useEffect(() => {
    const onClick = (e) => {
      if (btnRef.current?.contains(e.target)) return;
      if (panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  // Đóng khi cuộn trang hoặc resize để tránh dropdown "lơ lửng" sai vị trí Lưu ý
  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    if (next && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const panelWidth = 320;
      // Căn phải theo nút, nhưng không để tràn ra khỏi mép trái màn hình
      const left = Math.max(8, Math.min(r.left, window.innerWidth - panelWidth - 8));
      setPos({ top: r.bottom + 8, left });
    }
    setOpen(next);
    if (next) fetch();
  };

  const handleClick = (n) => {
    if (!n.is_read) markRead(n.id);
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  return (
    <>
      <button ref={btnRef} onClick={toggle}
        style={{ position: 'relative', width: 34, height: 34, borderRadius: 8, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9db8d2', fontSize: 17, flexShrink: 0 }}>
        🔔
        {unreadCount > 0 && (
          <span style={{ position: 'absolute', top: 2, right: 2, minWidth: 15, height: 15, borderRadius: 8, background: '#e74c3c', color: '#fff', fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px' }}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && pos && createPortal(
        <div ref={panelRef} style={{ position: 'fixed', top: pos.top, left: pos.left, width: 320, maxWidth: 'calc(100vw - 16px)', background: 'var(--wt-surface)', borderRadius: 12, border: '1.5px solid var(--wt-line)', boxShadow: '0 10px 32px rgba(0,0,0,.18)', zIndex: 1000, overflow: 'hidden' }}>
          <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--wt-line)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--wt-ink)', flex: 1 }}>{t('notif_title')}</div>
            {unreadCount > 0 && (
              <button onClick={markAllRead} style={{ fontSize: 11, color: '#3a7bd5', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>
                {t('notif_mark_all_read')}
              </button>
            )}
          </div>
          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {!items.length && (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--wt-text-4)', fontSize: 12 }}>{t('notif_empty')}</div>
            )}
            {items.map((n) => (
              <div key={n.id} onClick={() => handleClick(n)}
                style={{ padding: '10px 14px', display: 'flex', gap: 10, cursor: 'pointer', borderBottom: '1px solid var(--wt-surface-2)', background: n.is_read ? 'transparent' : 'var(--wt-tint-primary)' }}
                onMouseEnter={e => e.currentTarget.style.background = n.is_read ? 'var(--wt-surface-2)' : 'var(--wt-tint-primary)'}
                onMouseLeave={e => e.currentTarget.style.background = n.is_read ? 'transparent' : 'var(--wt-tint-primary)'}>
                <span style={{ fontSize: 16, flexShrink: 0 }}>{TYPE_ICON[n.type] || '🔔'}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--wt-ink)', lineHeight: 1.4 }}><NotificationText n={n} t={t} /></div>
                  <div style={{ fontSize: 10, color: 'var(--wt-text-4)', marginTop: 3 }}>{fmtAgo(n.created_at, i18n.language)}</div>
                </div>
                {!n.is_read && <div style={{ width: 7, height: 7, borderRadius: '50%', background: '#3a7bd5', flexShrink: 0, marginTop: 4 }} />}
              </div>
            ))}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}