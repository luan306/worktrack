import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api, { clearApiCache } from '../../api/client';
import useAuth from '../../store/authStore';
import { notify, toast } from '../../components/AppToast';
import { confirmDialog } from '../../components/ConfirmDialog';
import { useReasonDialog } from '../../components/ReasonDialog';
const C = {
  primary: '#3654ff', dark: 'var(--wt-ink)', success: '#17b26a',
  warning: '#f59e0b', danger: '#e5384d', border: 'var(--wt-line)', bg: 'var(--wt-surface-2)',
};

// Icon + màu theo loại hành động — dễ quét mắt khi danh sách dài
const ACTION_META = {
  request_created:          { icon: '➕', color: C.primary, bg: 'var(--wt-tint-primary)' },
  request_deleted:          { icon: '🗑', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  request_assignee_added:   { icon: '👤', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  request_assignee_removed: { icon: '👤', color: C.warning, bg: 'var(--wt-tint-warning)' },
  request_link_added:       { icon: '🔗', color: C.primary, bg: 'var(--wt-tint-primary)' },
  request_link_removed:     { icon: '🔗', color: C.warning, bg: 'var(--wt-tint-warning)' },
  request_scored:           { icon: '⭐', color: '#8e44ad', bg: 'var(--wt-tint-violet)' },
  request_completed:        { icon: '✅', color: C.success, bg: 'var(--wt-tint-success)' },
  daily_scored:             { icon: '📅', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  daily_score_edited:       { icon: '✏️', color: C.warning, bg: 'var(--wt-tint-warning)' },
  daily_task_created:       { icon: '🆕', color: C.primary, bg: 'var(--wt-tint-primary)' },
  daily_group_created:      { icon: '🏭', color: C.primary, bg: 'var(--wt-tint-primary)' },
  request_updated:          { icon: '📝', color: C.primary, bg: 'var(--wt-tint-primary)' },
  daily_task_updated:       { icon: '✏️', color: C.warning, bg: 'var(--wt-tint-warning)' },
  daily_task_deleted:       { icon: '🗑', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  daily_group_updated:      { icon: '✏️', color: C.warning, bg: 'var(--wt-tint-warning)' },
  daily_group_deleted:      { icon: '🗑', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  score_period_locked:      { icon: '🔒', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  user_created:             { icon: '👤', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  user_updated:             { icon: '👤', color: C.primary, bg: 'var(--wt-tint-primary)' },
  user_role_changed:        { icon: '🛡', color: '#8e44ad', bg: 'var(--wt-tint-violet)' },
  user_locked:              { icon: '🔒', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  user_unlocked:            { icon: '🔓', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  user_deleted:             { icon: '🗑', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  user_imported:            { icon: '📥', color: C.primary, bg: 'var(--wt-tint-primary)' },
  permission_changed:       { icon: '🔐', color: '#8e44ad', bg: 'var(--wt-tint-violet)' },
  setting_changed:          { icon: '🔔', color: '#f59e0b', bg: 'var(--wt-tint-warning)' },
  access_changed:           { icon: '🔐', color: '#7c3aed', bg: 'var(--wt-tint-violet)' },
  workflow_changed:         { icon: '🔀', color: '#3654ff', bg: 'var(--wt-tint-primary)' },
  worklog_reviewed:         { icon: '✅', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  user_change_stage_approved: { icon: '☑️', color: '#7c3aed', bg: 'var(--wt-tint-violet)' },
  user_change_requested:    { icon: '📨', color: '#f59e0b', bg: 'var(--wt-tint-warning)' },
  user_avatar_changed:      { icon: '🖼', color: C.primary, bg: 'var(--wt-tint-primary)' },
  user_change_rejected:     { icon: '❌', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  request_admin_edit:       { icon: '🛠', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  user_password_reset:      { icon: '🔑', color: C.warning, bg: 'var(--wt-tint-warning)' },
  user_password_changed:    { icon: '🔑', color: 'var(--wt-text-3)',    bg: 'var(--wt-surface-3)' },
  group_created:            { icon: '🏭', color: C.primary, bg: 'var(--wt-tint-primary)' },
  group_updated:            { icon: '🏭', color: C.warning, bg: 'var(--wt-tint-warning)' },
  group_deleted:            { icon: '🗑', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  group_member_added:       { icon: '👥', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  group_member_removed:     { icon: '👥', color: C.warning, bg: 'var(--wt-tint-warning)' },
  worklog_scored:           { icon: '🗓', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  worklog_score_edited:     { icon: '✏️', color: C.warning, bg: 'var(--wt-tint-warning)' },
  worklog_day_off:          { icon: '🌴', color: '#0d9488', bg: 'var(--wt-tint-teal)' },
  holiday_set:              { icon: '🎉', color: '#e5384d', bg: 'var(--wt-tint-danger)' },
  holiday_removed:          { icon: '🗑', color: 'var(--wt-text-3)', bg: 'var(--wt-surface-3)' },
  worklog_entry_updated:    { icon: '✏️', color: C.primary, bg: 'var(--wt-tint-primary)' },
  worklog_entry_deleted:    { icon: '🗑', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  activity_log_purged:      { icon: '🧹', color: C.danger,  bg: 'var(--wt-tint-danger)' },
  activity_log_restored:    { icon: '♻️', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  log_mode_changed:         { icon: '🔕', color: '#7c3aed', bg: 'var(--wt-tint-violet)' },
};
const defaultMeta = { icon: '📝', color: 'var(--wt-text-3)', bg: 'var(--wt-surface-3)' };

const ACTION_LABELS = {
  request_created:          'Tạo CV',
  request_deleted:          'Xóa CV',
  request_assignee_added:   'Thêm người',
  request_assignee_removed: 'Xóa người',
  request_link_added:       'Đính kèm link',
  request_link_removed:     'Xóa link',
  request_scored:           'Chấm điểm CV',
  request_completed:        'Duyệt hoàn thành',
  daily_scored:             'Chấm điểm Daily',
  daily_score_edited:       'Sửa điểm Daily',
  daily_task_created:       'Tạo công việc Daily',
  daily_group_created:      'Tạo nhóm Daily',
  request_updated:          'Sửa CV',
  daily_task_updated:       'Sửa công việc Daily',
  daily_task_deleted:       'Xóa công việc Daily',
  daily_group_updated:      'Sửa nhóm Daily',
  daily_group_deleted:      'Xóa nhóm Daily',
  score_period_locked:      'Chốt kỳ & reset điểm',
  user_created:             'Tạo tài khoản',
  user_updated:             'Sửa tài khoản',
  user_role_changed:        'Đổi vai trò',
  user_locked:              'Khóa tài khoản',
  user_unlocked:            'Mở khóa tài khoản',
  user_deleted:             'Xóa tài khoản',
  user_imported:            'Nhập tài khoản',
  permission_changed:       'Đổi phân quyền',
  setting_changed:          'Đổi cài đặt thông báo',
  access_changed:           'Chỉnh phân quyền',
  workflow_changed:         'Đổi quy trình',
  worklog_reviewed:         'Duyệt điểm CV hằng ngày',
  user_change_stage_approved: 'Đồng ý 1 bước duyệt tài khoản',
  user_change_requested:    'Gửi yêu cầu sửa tài khoản nhóm khác',
  user_avatar_changed:      'Đổi ảnh đại diện',
  user_change_rejected:     'Từ chối yêu cầu sửa tài khoản',
  request_admin_edit:       'Admin sửa CV trực tiếp',
  user_password_reset:      'Đặt lại mật khẩu',
  user_password_changed:    'Tự đổi mật khẩu',
  group_created:            'Tạo nhóm',
  group_updated:            'Sửa nhóm',
  group_deleted:            'Xóa nhóm',
  group_member_added:       'Thêm vào nhóm',
  group_member_removed:     'Gỡ khỏi nhóm',
  worklog_scored:           'Chấm điểm công việc hằng ngày',
  worklog_score_edited:     'Sửa điểm công việc hằng ngày',
  worklog_day_off:          'Ngày nghỉ (công việc hằng ngày)',
  holiday_set:              'Đặt ngày nghỉ lễ công ty',
  holiday_removed:          'Xóa ngày nghỉ lễ công ty',
  worklog_entry_updated:    'Sửa công việc hằng ngày',
  worklog_entry_deleted:    'Xóa công việc hằng ngày',
  activity_log_purged:      'Xóa lịch sử của 1 người',
  activity_log_restored:    'Khôi phục lịch sử đã xóa',
  log_mode_changed:         'Đổi chế độ ghi nhật ký',
};

// Thao tác do hệ thống tự chạy (VD: tự động chốt kỳ) không có người thực hiện
const SYSTEM = 'Hệ thống';

const Chip = ({ color = C.primary, name = '?', size = 22 }) => {
  const ini = (name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: color, color: '#fff', fontSize: size > 24 ? 12 : 9, fontWeight: 700 }}>
      {ini}
    </div>
  );
};

// Xuất CSV cho toàn bộ danh sách ĐANG LỌC
const exportCsv = async (filters) => {
  const p = new URLSearchParams({ page: 1, limit: 1000 });
  if (filters.type)  p.append('action_type', filters.type);
  if (filters.actor) p.append('actor_id', filters.actor);
  if (filters.from)  p.append('from', filters.from);
  if (filters.to)    p.append('to', filters.to);
  if (filters.q)     p.append('q', filters.q);
  const { data } = await api.get(`/activity-logs?${p}`);
  const items = data.data.items || [];

  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [
    ['Thời gian', 'Người thực hiện', 'Loại hành động', 'Mô tả'].map(esc).join(','),
    ...items.map(item => [
      new Date(item.created_at).toLocaleString('vi-VN'),
      item.actor_name || SYSTEM,
      ACTION_LABELS[item.action_type] || item.action_type,
      item.description,
    ].map(esc).join(',')),
  ].join('\n');

  const BOM = '\uFEFF';
  const blob = new Blob([BOM + rows], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `lich_su_thay_doi_${new Date().toLocaleDateString('sv-SE')}.csv`; // sv-SE = YYYY-MM-DD theo giờ máy (toISOString là giờ UTC)
  a.click();
  URL.revokeObjectURL(url);
};

export default function ActivityLogPage() {
  const { t, i18n } = useTranslation();
  const currentLocale = { vi: 'vi-VN', en: 'en-US', ja: 'ja-JP' }[i18n.language] || 'vi-VN';

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [actionTypes, setActionTypes] = useState([]);
  const [users, setUsers] = useState([]);
  const [exporting, setExporting] = useState(false);

  const [filterType, setFilterType] = useState('');
  const [filterActor, setFilterActor] = useState('');
  const [actorSearchText, setActorSearchText] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  // 🔍 tìm theo tên công việc / nội dung — gõ xong 0,4s mới tìm (không gọi máy chủ theo từng phím)
  const [searchText, setSearchText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const h = setTimeout(() => { setQ(searchText.trim()); setPage(1); }, 400); return () => clearTimeout(h); }, [searchText]);
  const isAdmin = useAuth(s => s.user?.role === 'admin');
  const [reasonDialog, askReason] = useReasonDialog();
  const [showTrash, setShowTrash] = useState(false);
  const [showModes, setShowModes] = useState(false);
  const actorInputRef = useRef(null);
  // bấm tên người trong bảng → lọc theo người đó
  const pickActor = (id, name) => { if (!id) return; setFilterActor(id); setActorSearchText(name || ''); setPage(1); };

  useEffect(() => {
    api.get('/activity-logs/action-types').then(r => setActionTypes(r.data.data || [])).catch(() => {});
    api.get('/users').then(r => setUsers(r.data.data || [])).catch(() => {});
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ page, limit: 30 });
      if (filterType)  p.append('action_type', filterType);
      if (filterActor) p.append('actor_id', filterActor);
      if (filterFrom)  p.append('from', filterFrom);
      if (filterTo)    p.append('to', filterTo);
      if (q)           p.append('q', q);
      const { data } = await api.get(`/activity-logs?${p}`, { cache: false });
      setItems(data.data.items || []);
      setTotalPages(data.data.totalPages || 1);
      setTotal(data.data.total || 0);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [page, filterType, filterActor, filterFrom, filterTo, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmtDt = (d) => {
    if (!d) return '—';
    const dt = new Date(d);
    return `${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')} · ${dt.toLocaleDateString(currentLocale)}`;
  };

  const resetFilters = () => { setFilterType(''); setFilterActor(''); setActorSearchText(''); setFilterFrom(''); setFilterTo(''); setSearchText(''); setQ(''); setPage(1); };
  const hasFilters = filterType || filterActor || filterFrom || filterTo || q;

  // 🗑 Xóa lịch sử của người đang chọn (trong khoảng ngày đang lọc nếu có) — chuyển vào bản sao lưu, khôi phục được
  const actorName = users.find(u => String(u.id) === String(filterActor))?.full_name || actorSearchText;
  const purgeActor = async () => {
    const params = { actor_id: filterActor, from: filterFrom || undefined, to: filterTo || undefined };
    let pv;
    try { pv = (await api.get('/admin/activity-logs/purge-preview', { params, cache: false })).data.data; }
    catch (e) { return notify(e); }
    if (!pv.count) return notify(t('al_purge_none', { defaultValue: 'Người này không có mục lịch sử nào để xóa' }), 'info');
    const range = filterFrom || filterTo ? `${filterFrom || '…'} → ${filterTo || '…'}` : t('al_purge_all_time', { defaultValue: 'Toàn bộ thời gian' });
    const reason = await askReason(t('al_purge_title', { name: pv.name, defaultValue: `Xóa lịch sử của ${pv.name}` }), [
      `${t('al_purge_count', { defaultValue: 'Số mục sẽ xóa' })}: ${pv.count}`,
      `${t('al_purge_range', { defaultValue: 'Khoảng thời gian' })}: ${range}`,
      t('al_purge_backup_note', { defaultValue: 'Không xóa hẳn — được lưu vào bản sao lưu, khôi phục lại được bất cứ lúc nào (nút 🗂 Bản sao lưu).' }),
    ], { danger: true, okLabel: `🗑 ${t('al_purge_ok', { count: pv.count, defaultValue: `Xóa ${pv.count} mục` })}`,
      hints: ['Nhân viên đã nghỉ việc', 'Dữ liệu thử nghiệm', 'Nhập nhầm, làm lại từ đầu', 'Theo yêu cầu của Manager'] });
    if (!reason) return;
    try {
      const r = (await api.post('/admin/activity-logs/purge', { ...params, reason })).data.data;
      clearApiCache();
      toast({ kind: 'success', title: t('al_purge_done', { count: r.count, defaultValue: `Đã xóa ${r.count} mục lịch sử` }),
        note: t('al_purge_done_note', { defaultValue: 'Đã lưu bản sao lưu — mở 🗂 Bản sao lưu để khôi phục.' }),
        action: { label: t('al_restore', { defaultValue: 'Khôi phục' }), onClick: () => restoreBatch(r.batchId, pv.name, r.count) } });
      setPage(1); load();
    } catch (e) { notify(e); }
  };
  // 🗑 xóa 1 dòng (có sao lưu) — không cho xóa dòng ghi việc xóa / khôi phục
  const KEEP = ['activity_log_purged', 'activity_log_restored'];
  const purgeRow = async (item) => {
    const reason = await askReason(t('al_row_title', { defaultValue: 'Xóa dòng lịch sử này?' }), [
      `${item.actor_name || SYSTEM} · ${fmtDt(item.created_at)}`,
      item.description,
      t('al_purge_backup_note', { defaultValue: 'Không xóa hẳn — được lưu vào bản sao lưu, khôi phục lại được bất cứ lúc nào (nút 🗂 Bản sao lưu).' }),
    ], { danger: true, okLabel: `🗑 ${t('al_row_ok', { defaultValue: 'Xóa dòng này' })}`,
      hints: ['Ghi nhầm', 'Dữ liệu thử nghiệm', 'Trùng lặp', 'Theo yêu cầu của Manager'] });
    if (!reason) return;
    try {
      const r = (await api.post('/admin/activity-logs/purge-rows', { ids: [item.id], reason })).data.data;
      clearApiCache();
      setItems(list => list.filter(x => x.id !== item.id)); setTotal(n => Math.max(0, n - 1)); // ẩn ngay, không chờ tải lại
      toast({ kind: 'success', title: t('al_row_done', { defaultValue: 'Đã xóa 1 dòng lịch sử' }),
        note: t('al_purge_done_note', { defaultValue: 'Đã lưu bản sao lưu — mở 🗂 Bản sao lưu để khôi phục.' }),
        action: { label: t('al_restore', { defaultValue: 'Khôi phục' }), onClick: () => restoreBatch(r.batchId, item.actor_name || SYSTEM, 1) } });
      load();
    } catch (e) { notify(e); }
  };
  const restoreBatch = async (id, name, count) => {
    if (!(await confirmDialog({ kind: 'success', icon: '♻️', title: t('al_restore_q', { defaultValue: 'Khôi phục lịch sử đã xóa?' }),
      details: [[t('activity_log_th_actor', { defaultValue: 'Người thực hiện' }), name], [t('al_purge_count', { defaultValue: 'Số mục' }), count]],
      confirmLabel: t('al_restore', { defaultValue: 'Khôi phục' }) }))) return false;
    try {
      const r = (await api.post(`/admin/activity-logs/deletions/${id}/restore`)).data.data;
      clearApiCache();
      notify(t('al_restore_done', { count: r.count, defaultValue: `Đã khôi phục ${r.count} mục` }), 'success');
      load();
      return true;
    } catch (e) { notify(e); return false; }
  };

  const handleExport = async () => {
    setExporting(true);
    try { await exportCsv({ type: filterType, actor: filterActor, from: filterFrom, to: filterTo, q }); }
    catch (e) { notify(e); }
    finally { setExporting(false); }
  };

  return (
    <div className="al-root" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--wt-surface)', minWidth: 0 }}>
      <style>{`
        .al-root { box-sizing: border-box; }
        .al-root *, .al-root *::before, .al-root *::after { box-sizing: border-box; }
        .al-root button { -webkit-tap-highlight-color: transparent; touch-action: manipulation; transition: transform .1s ease, background .15s, color .15s, border-color .15s; }
        .al-root button:active { transform: scale(0.96); }
        .al-root .al-row-del { opacity: .45; } .al-root tr:hover .al-row-del { opacity: 1; } .al-root .al-row-del:hover { background: var(--wt-tint-danger) !important; }
        @media (max-width: 768px) {
          .al-root .al-filterbar { flex-wrap: wrap !important; padding: 8px 12px !important; }
          .al-root .al-filterbar > * { flex: 1 1 130px !important; }
        }
      `}</style>

      {/* Topbar */}
      <div style={{ padding: '10px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 10, background: 'var(--wt-surface)', flexShrink: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 800, color: C.dark, flex: 1 }}>📜 {t('activity_log_title', { defaultValue: 'Lịch sử thay đổi' })}</div>
        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 9px', borderRadius: 9, background: 'var(--wt-tint-primary)', color: C.primary }}>
          {t('activity_log_total', { count: total, defaultValue: `${total} mục` })}
        </span>
        <button onClick={handleExport} disabled={exporting || loading}
          style={{ padding: '5px 12px', borderRadius: 7, border: `1.5px solid ${C.border}`, background: exporting ? 'var(--wt-surface-3)' : 'var(--wt-surface)', fontSize: 11, fontWeight: 600, cursor: exporting ? 'default' : 'pointer', color: exporting ? 'var(--wt-text-4)' : 'var(--wt-text-2)', display: 'flex', alignItems: 'center', gap: 5 }}>
          {exporting ? '⏳' : '⬇️'} {t('activity_log_export', { defaultValue: 'Xuất CSV' })}
        </button>
        {isAdmin && (
          <button onClick={() => {
              if (filterActor) return purgeActor();
              notify(t('al_pick_person_first', { defaultValue: 'Chọn người cần xóa lịch sử: gõ tên ở ô "Gõ tên để tìm…" hoặc bấm vào tên trong bảng' }), 'info');
              actorInputRef.current?.focus();
            }}
            title={t('al_purge_hint', { defaultValue: 'Xóa lịch sử của 1 người (trong khoảng ngày đang lọc nếu có) — có bản sao lưu, khôi phục được' })}
            style={{ padding: '5px 12px', borderRadius: 7, border: `1.5px solid ${C.danger}55`, background: 'var(--wt-tint-danger)', fontSize: 11, fontWeight: 700, cursor: 'pointer', color: C.danger, display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
            🗑 {filterActor ? t('al_purge_btn', { name: actorName, defaultValue: `Xóa lịch sử của ${actorName}` }) : t('al_purge_btn_generic', { defaultValue: 'Xóa lịch sử 1 người' })}
          </button>
        )}
        {isAdmin && (
          <button onClick={() => setShowModes(true)} title={t('al_modes_hint', { defaultValue: 'Tắt ghi / ghi tóm tắt nhật ký của từng người' })}
            style={{ padding: '5px 12px', borderRadius: 7, border: `1.5px solid ${C.border}`, background: 'var(--wt-surface)', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'var(--wt-text-2)', display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
            🔕 {t('al_modes', { defaultValue: 'Chế độ ghi' })}
          </button>
        )}
        {isAdmin && (
          <button onClick={() => setShowTrash(true)} title={t('al_trash_hint', { defaultValue: 'Các lần đã xóa lịch sử — khôi phục lại' })}
            style={{ padding: '5px 12px', borderRadius: 7, border: `1.5px solid ${C.border}`, background: 'var(--wt-surface)', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'var(--wt-text-2)', display: 'flex', alignItems: 'center', gap: 5 }}>
            🗂 {t('al_trash', { defaultValue: 'Bản sao lưu' })}
          </button>
        )}
      </div>

      {/* Filter bar */}
      <div className="al-filterbar" style={{ padding: '8px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 8, background: C.bg, flexShrink: 0 }}>
        <input type="search" value={searchText} onChange={e => setSearchText(e.target.value)}
          placeholder={`🔍 ${t('al_search_task', { defaultValue: 'Tìm tên công việc, nội dung, mã CV…' })}`}
          style={{ padding: '5px 9px', borderRadius: 7, border: `1.5px solid ${q ? C.primary : 'var(--wt-line)'}`, fontSize: 11, color: 'var(--wt-text-2)', outline: 'none', background: 'var(--wt-surface)', width: 220 }} />
        <select value={filterType} onChange={e => { setFilterType(e.target.value); setPage(1); }}
          style={{ padding: '5px 9px', borderRadius: 7, border: '1.5px solid var(--wt-line)', fontSize: 11, color: 'var(--wt-text-2)', outline: 'none', background: 'var(--wt-surface)' }}>
          <option value="">{t('activity_log_all_types', { defaultValue: 'Tất cả loại' })}</option>
          {actionTypes.map(type => (
            <option key={type} value={type}>{ACTION_LABELS[type] || type}</option>
          ))}
        </select>
        <input ref={actorInputRef} list="activity-log-actor-list" value={actorSearchText}
          placeholder={`🔍 ${t('activity_log_search_person', { defaultValue: 'Gõ tên để tìm...' })}`}
          onChange={e => {
            const val = e.target.value;
            setActorSearchText(val);
            const match = users.find(u => u.full_name === val);
            setFilterActor(match ? match.id : '');
            setPage(1);
          }}
          style={{ padding: '5px 9px', borderRadius: 7, border: `1.5px solid ${filterActor?C.primary:'var(--wt-line)'}`, fontSize: 11, color: 'var(--wt-text-2)', outline: 'none', background: 'var(--wt-surface)', width: 150 }} />
        <datalist id="activity-log-actor-list">
          {[...users].sort((a,b)=>a.full_name.localeCompare(b.full_name,'vi')).map(u => (
            <option key={u.id} value={u.full_name} />
          ))}
        </datalist>
        <input type="date" value={filterFrom} onChange={e => { setFilterFrom(e.target.value); setPage(1); }}
          style={{ padding: '5px 9px', borderRadius: 7, border: '1.5px solid var(--wt-line)', fontSize: 11, color: 'var(--wt-text-2)', outline: 'none', background: 'var(--wt-surface)' }} />
        <span style={{ fontSize: 11, color: 'var(--wt-text-4)' }}>{t('daily_to', { defaultValue: 'đến' })}</span>
        <input type="date" value={filterTo} onChange={e => { setFilterTo(e.target.value); setPage(1); }}
          style={{ padding: '5px 9px', borderRadius: 7, border: '1.5px solid var(--wt-line)', fontSize: 11, color: 'var(--wt-text-2)', outline: 'none', background: 'var(--wt-surface)' }} />
        {hasFilters && (
          <button onClick={resetFilters} style={{ padding: '5px 10px', borderRadius: 7, border: '1.5px solid var(--wt-line)', background: 'var(--wt-surface)', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'var(--wt-text-3)' }}>
            ✕ {t('activity_log_clear_filters', { defaultValue: 'Xóa lọc' })}
          </button>
        )}
      </div>

      {/* List — dạng bảng có ô kẻ lưới như Excel */}
      <div style={{ flex: 1, overflow: 'auto', background: 'var(--wt-surface)' }}>
        {loading && <div style={{ textAlign: 'center', padding: 30, color: 'var(--wt-text-4)', fontSize: 12 }}>⏳</div>}

        {!loading && !items.length && (
          <div style={{ textAlign: 'center', padding: 40, color: 'var(--wt-text-4)', fontSize: 12 }}>
            {t('activity_log_empty', { defaultValue: 'Không có hoạt động nào' })}
          </div>
        )}

        {!loading && items.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, minWidth: 760 }}>
            <thead>
              <tr>
                {['', t('activity_log_th_time', { defaultValue: 'Thời gian' }), t('activity_log_th_actor', { defaultValue: 'Người thực hiện' }), t('activity_log_th_type', { defaultValue: 'Loại hành động' }), t('activity_log_th_desc', { defaultValue: 'Mô tả' }), ...(isAdmin ? [''] : [])].map((h,i) => (
                  <th key={i} style={{ position: 'sticky', top: 0, background: C.bg, color: 'var(--wt-text-3)', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.3px', textAlign: 'left', padding: '6px 10px', border: `1px solid ${C.border}`, whiteSpace: 'nowrap' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map(item => {
                const meta = ACTION_META[item.action_type] || defaultMeta;
                return (
                  <tr key={item.id}
                    onMouseEnter={e=>e.currentTarget.style.background=C.bg}
                    onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                    <td style={{ border: `1px solid ${C.border}`, padding: '4px 8px', textAlign: 'center', width: 26 }}>{meta.icon}</td>
                    <td style={{ border: `1px solid ${C.border}`, padding: '4px 10px', color: 'var(--wt-text-3)', whiteSpace: 'nowrap' }}>{fmtDt(item.created_at)}</td>
                    <td style={{ border: `1px solid ${C.border}`, padding: '4px 10px', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Chip color={item.actor_color || 'var(--wt-text-3)'} name={item.actor_name || SYSTEM} size={18} />
                        <span onClick={() => pickActor(item.actor_id, item.actor_name)} title={item.actor_name ? t('al_filter_by_person', { defaultValue: 'Bấm để xem / xóa lịch sử của người này' }) : undefined}
                          style={{ color: C.dark, fontWeight: 600, cursor: item.actor_name ? 'pointer' : 'default', textDecoration: String(filterActor) === String(item.actor_id) ? 'underline' : 'none' }}>{item.actor_name || SYSTEM}</span>
                      </div>
                    </td>
                    <td style={{ border: `1px solid ${C.border}`, padding: '4px 10px', whiteSpace: 'nowrap' }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 7px', borderRadius: 6, background: meta.bg, color: meta.color }}>
                        {ACTION_LABELS[item.action_type] || item.action_type}
                      </span>
                    </td>
                    <td style={{ border: `1px solid ${C.border}`, padding: '4px 10px', color: C.dark }}>{item.description}</td>
                    {isAdmin && (
                      <td style={{ border: `1px solid ${C.border}`, padding: '2px 4px', textAlign: 'center', width: 34 }}>
                        {!KEEP.includes(item.action_type) && (
                          <button onClick={() => purgeRow(item)} title={t('al_row_hint', { defaultValue: 'Xóa dòng này (có sao lưu, khôi phục được)' })} aria-label={t('al_row_ok', { defaultValue: 'Xóa dòng này' })}
                            className="al-row-del" style={{ width: 24, height: 24, borderRadius: 6, border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 12, color: C.danger }}>🗑</button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {reasonDialog}
      {showModes && <LogModesPanel t={t} fmtDt={fmtDt} users={users} askReason={askReason} onClose={() => setShowModes(false)} onChanged={load} />}
      {showTrash && <TrashPanel t={t} fmtDt={fmtDt} onClose={() => setShowTrash(false)} onRestore={restoreBatch} />}

      {/* Pagination */}
      {!loading && totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, padding: '8px 14px', borderTop: `1px solid ${C.border}`, background: 'var(--wt-surface)', flexShrink: 0 }}>
          <button disabled={page === 1} onClick={() => setPage(p => p - 1)}
            style={{ padding: '4px 11px', borderRadius: 7, border: `1.5px solid ${C.border}`, background: 'var(--wt-surface)', fontSize: 11, fontWeight: 600, cursor: page === 1 ? 'default' : 'pointer', color: page === 1 ? 'var(--wt-text-4)' : 'var(--wt-text-2)' }}>
            ‹ {t('board_prev', { defaultValue: 'Trước' })}
          </button>
          <span style={{ fontSize: 11, color: 'var(--wt-text-3)' }}>{page} / {totalPages}</span>
          <button disabled={page === totalPages} onClick={() => setPage(p => p + 1)}
            style={{ padding: '4px 11px', borderRadius: 7, border: `1.5px solid ${C.border}`, background: 'var(--wt-surface)', fontSize: 11, fontWeight: 600, cursor: page === totalPages ? 'default' : 'pointer', color: page === totalPages ? 'var(--wt-text-4)' : 'var(--wt-text-2)' }}>
            {t('board_next', { defaultValue: 'Sau' })} ›
          </button>
        </div>
      )}
    </div>
  );
}

// 🗂 Bản sao lưu: các lần đã xóa lịch sử — bấm Khôi phục để trả lại đúng chỗ cũ
function TrashPanel({ t, fmtDt, onClose, onRestore }) {
  const [rows, setRows] = useState(null);
  const load = () => api.get('/admin/activity-logs/deletions', { cache: false })
    .then(r => setRows(r.data.data || [])).catch((e) => { notify(e); setRows([]); });
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const day = (d) => (d ? new Date(d).toLocaleDateString('vi-VN') : '…');
  return (
    <div onMouseDown={e => e.target === e.currentTarget && onClose()}
      style={{ position: 'fixed', inset: 0, zIndex: 400, background: 'rgba(15,23,41,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ width: 'min(760px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', background: 'var(--wt-surface)', borderRadius: 16, border: '1px solid var(--wt-line)', boxShadow: '0 24px 60px rgba(15,23,41,.3)', overflow: 'hidden' }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--wt-line)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--wt-ink)' }}>🗂 {t('al_trash_title', { defaultValue: 'Bản sao lưu lịch sử đã xóa' })}</div>
            <div style={{ fontSize: 11.5, color: 'var(--wt-text-3)', marginTop: 2 }}>{t('al_trash_sub', { defaultValue: 'Mỗi lần xóa lịch sử đều được lưu lại ở đây. Khôi phục = trả về đúng vị trí, đúng thời gian cũ.' })}</div>
          </div>
          <button onClick={onClose} aria-label="Đóng" style={{ width: 28, height: 28, borderRadius: 8, border: 'none', background: 'var(--wt-surface-3)', color: 'var(--wt-text-2)', cursor: 'pointer', fontSize: 15 }}>×</button>
        </div>
        <div style={{ overflow: 'auto', padding: 12 }}>
          {rows === null && <div style={{ textAlign: 'center', padding: 24, color: 'var(--wt-text-4)' }}>⏳</div>}
          {rows?.length === 0 && <div style={{ textAlign: 'center', padding: 28, color: 'var(--wt-text-4)', fontSize: 12 }}>{t('al_trash_empty', { defaultValue: 'Chưa xóa lịch sử lần nào' })}</div>}
          {rows?.map(b => (
            <div key={b.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 12px', border: '1px solid var(--wt-line)', borderRadius: 12, marginBottom: 8, background: b.restored_at ? 'var(--wt-surface-2)' : 'var(--wt-surface)' }}>
              <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
                <div style={{ fontWeight: 800, color: 'var(--wt-ink)' }}>
                  #{b.id} · {b.target_name} · <span style={{ color: C.danger }}>{b.row_count} {t('al_items', { defaultValue: 'mục' })}</span>
                  <span style={{ fontWeight: 600, color: 'var(--wt-text-3)' }}> · {b.note ? t('al_by_rows', { defaultValue: 'Xóa từng dòng' }) : b.date_from || b.date_to ? `${day(b.date_from)} → ${day(b.date_to)}` : t('al_purge_all_time', { defaultValue: 'Toàn bộ thời gian' })}</span>
                </div>
                {b.note && <div style={{ color: 'var(--wt-text-2)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.note}>“{b.note}”</div>}
                <div style={{ color: 'var(--wt-text-3)', marginTop: 3 }}>
                  🗑 {b.deleted_by_name || '—'} · {fmtDt(b.deleted_at)}{b.reason ? <> · <i>{b.reason}</i></> : null}
                </div>
                {b.restored_at && <div style={{ color: C.success, marginTop: 3, fontWeight: 600 }}>♻️ {t('al_restored_by', { defaultValue: 'Đã khôi phục bởi' })} {b.restored_by_name || '—'} · {fmtDt(b.restored_at)}</div>}
              </div>
              {!b.restored_at && (
                <button onClick={async () => { if (await onRestore(b.id, b.target_name, b.row_count)) load(); }}
                  style={{ padding: '6px 12px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg, #17b26a, #0f9157)', color: '#fff', fontSize: 12, fontWeight: 800, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  ♻️ {t('al_restore', { defaultValue: 'Khôi phục' })}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


// 🔕 Chế độ ghi nhật ký theo từng người: Ghi bình thường / Ghi tóm tắt (không chi tiết) / Tắt ghi
const MODE_LOOK = {
  normal: { icon: '📝', label: 'Ghi bình thường', color: '#17b26a', bg: 'var(--wt-tint-success)' },
  brief:  { icon: '📄', label: 'Ghi tóm tắt (không chi tiết)', color: '#f59e0b', bg: 'var(--wt-tint-warning)' },
  off:    { icon: '🔕', label: 'Tắt ghi', color: '#e5384d', bg: 'var(--wt-tint-danger)' },
};
function LogModesPanel({ t, fmtDt, users, askReason, onClose, onChanged }) {
  const [rows, setRows] = useState(null);
  const [pick, setPick] = useState('');
  const [mode, setMode] = useState('off');
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/admin/log-modes', { cache: false }).then(r => setRows(r.data.data.items || [])).catch((e) => { notify(e); setRows([]); });
  useEffect(() => { load(); }, []);
  const label = (m) => t('al_mode_' + m, { defaultValue: MODE_LOOK[m].label });
  const save = async (user, newMode) => {
    const reason = await askReason(t('al_mode_q', { name: user.full_name, defaultValue: `Đổi chế độ ghi nhật ký của ${user.full_name}` }), [
      `${user.full_name} → ${MODE_LOOK[newMode].icon} ${label(newMode)}`,
      newMode === 'off' ? t('al_mode_off_note', { defaultValue: 'Từ giờ KHÔNG ghi bất cứ việc gì của người này (dòng đã ghi trước đó giữ nguyên).' })
        : newMode === 'brief' ? t('al_mode_brief_note', { defaultValue: 'Từ giờ chỉ ghi: ai, lúc nào, loại việc, CV / đối tượng nào — không ghi mô tả chi tiết.' })
        : t('al_mode_normal_note', { defaultValue: 'Ghi đầy đủ như bình thường.' }),
      t('al_mode_audit_note', { defaultValue: 'Việc đổi chế độ này luôn được ghi lại trong nhật ký.' }),
    ], { okLabel: `💾 ${t('save', { defaultValue: 'Lưu' })}`, hints: ['Tài khoản thử nghiệm', 'Tài khoản hệ thống / tự động', 'Theo yêu cầu của Manager', 'Trường hợp đặc biệt'] });
    if (!reason) return false;
    setBusy(true);
    try {
      const r = await api.put('/admin/log-modes', { user_id: user.id, mode: newMode, reason });
      setRows(r.data.data || []); clearApiCache(); onChanged?.();
      notify(t('al_mode_saved', { defaultValue: 'Đã lưu chế độ ghi nhật ký' }), 'success');
      return true;
    } catch (e) { notify(e); return false; } finally { setBusy(false); }
  };
  const pickedUser = users.find(u => u.full_name === pick);
  const listed = new Set((rows || []).map(r => r.user_id));
  return (
    <div onMouseDown={e => e.target === e.currentTarget && onClose()}
      style={{ position: 'fixed', inset: 0, zIndex: 400, background: 'rgba(15,23,41,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ width: 'min(760px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', background: 'var(--wt-surface)', borderRadius: 16, border: '1px solid var(--wt-line)', boxShadow: '0 24px 60px rgba(15,23,41,.3)', overflow: 'hidden' }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--wt-line)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--wt-ink)' }}>🔕 {t('al_modes_title', { defaultValue: 'Chế độ ghi nhật ký theo người' })}</div>
            <div style={{ fontSize: 11.5, color: 'var(--wt-text-3)', marginTop: 2 }}>{t('al_modes_sub', { defaultValue: 'Mặc định ai cũng được ghi đầy đủ. Chọn người cần ghi tóm tắt hoặc tắt ghi cho các trường hợp đặc biệt.' })}</div>
          </div>
          <button onClick={onClose} aria-label="Đóng" style={{ width: 28, height: 28, borderRadius: 8, border: 'none', background: 'var(--wt-surface-3)', color: 'var(--wt-text-2)', cursor: 'pointer', fontSize: 15 }}>×</button>
        </div>
        {/* thêm người */}
        <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--wt-line)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', background: 'var(--wt-surface-2)' }}>
          <input list="al-mode-users" value={pick} onChange={e => setPick(e.target.value)} placeholder={`🔍 ${t('al_mode_pick', { defaultValue: 'Gõ tên người…' })}`}
            style={{ flex: '1 1 220px', padding: '7px 10px', borderRadius: 8, border: `1.5px solid ${pickedUser ? C.primary : 'var(--wt-line)'}`, fontSize: 12.5, outline: 'none', background: 'var(--wt-surface)', color: 'var(--wt-ink)' }} />
          <datalist id="al-mode-users">{[...users].filter(u => !listed.has(u.id)).sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi')).map(u => <option key={u.id} value={u.full_name} />)}</datalist>
          <select value={mode} onChange={e => setMode(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: 8, border: '1.5px solid var(--wt-line)', fontSize: 12.5, background: 'var(--wt-surface)', color: 'var(--wt-ink)' }}>
            <option value="brief">📄 {label('brief')}</option>
            <option value="off">🔕 {label('off')}</option>
          </select>
          <button disabled={!pickedUser || busy} onClick={async () => { if (await save(pickedUser, mode)) setPick(''); }}
            style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: pickedUser ? 'linear-gradient(135deg, #3654ff, #2440d6)' : 'var(--wt-disabled)', color: '#fff', fontSize: 12, fontWeight: 800, cursor: pickedUser ? 'pointer' : 'default' }}>
            ＋ {t('al_mode_add', { defaultValue: 'Áp dụng' })}
          </button>
        </div>
        <div style={{ overflow: 'auto', padding: 12 }}>
          {rows === null && <div style={{ textAlign: 'center', padding: 24, color: 'var(--wt-text-4)' }}>⏳</div>}
          {rows?.length === 0 && <div style={{ textAlign: 'center', padding: 28, color: 'var(--wt-text-4)', fontSize: 12 }}>{t('al_modes_empty', { defaultValue: 'Chưa có ai — mọi người đều đang được ghi đầy đủ' })}</div>}
          {rows?.map(r => {
            const look = MODE_LOOK[r.mode] || MODE_LOOK.normal;
            const user = { id: r.user_id, full_name: r.full_name || r.username };
            return (
              <div key={r.user_id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 12px', border: '1px solid var(--wt-line)', borderRadius: 12, marginBottom: 8 }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
                  <div style={{ fontWeight: 800, color: 'var(--wt-ink)' }}>
                    {user.full_name} <span style={{ fontWeight: 600, color: 'var(--wt-text-3)' }}>· {r.username}</span>
                    <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 800, padding: '1px 8px', borderRadius: 8, background: look.bg, color: look.color }}>{look.icon} {label(r.mode)}</span>
                  </div>
                  <div style={{ color: 'var(--wt-text-3)', marginTop: 3 }}>{r.updated_by_name || '—'} · {fmtDt(r.updated_at)}{r.reason ? <> · <i>{r.reason}</i></> : null}</div>
                </div>
                <select value={r.mode} disabled={busy} onChange={e => save(user, e.target.value)} aria-label={t('al_mode_change', { defaultValue: 'Đổi chế độ' })}
                  style={{ padding: '6px 8px', borderRadius: 8, border: '1.5px solid var(--wt-line)', fontSize: 12, background: 'var(--wt-surface)', color: 'var(--wt-ink)' }}>
                  {['normal', 'brief', 'off'].map(m => <option key={m} value={m}>{MODE_LOOK[m].icon} {label(m)}</option>)}
                </select>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
