import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api, { clearApiCache } from '../../api/client';
import useAuth from '../../store/authStore';
import { toast, notify } from '../../components/AppToast';
import { onRealtime } from '../../lib/socket';
import { useNow } from '../../lib/useNow';
import { WithPresence } from '../../components/PresenceDot';
import useTaskRoom from '../../lib/useTaskRoom';
import { confirmDialog } from '../../components/ConfirmDialog';
import LinkCard from '../../components/LinkCard';
import { fetchChanged, mergeRows } from '../../lib/liveRequests';

const C = {
  primary:'#3654ff', dark:'var(--wt-ink)', success:'#17b26a',
  warning:'#f59e0b', danger:'#e5384d', border:'var(--wt-line)', bg:'var(--wt-surface-2)',
};

const STATUS = {
  pending:     { key:'req_status_pending',     color:'var(--wt-text-3)',    bg:'var(--wt-surface-2)',  icon:'⏳' },
  assigned:    { key:'req_status_pending',     color:'var(--wt-text-3)',    bg:'var(--wt-surface-2)',  icon:'⏳' },
  in_progress: { key:'req_status_in_progress', color:C.warning, bg:'var(--wt-tint-warning)',  icon:'🔄' },
  scoring:     { key:'req_status_scoring',     color:'#8e44ad', bg:'var(--wt-tint-violet)',  icon:'🏆' },
  reviewing:   { key:'req_status_reviewing',   color:C.primary, bg:'var(--wt-tint-primary)',  icon:'📋' },
  done:        { key:'req_status_done',        color:C.success, bg:'var(--wt-tint-success)',  icon:'✅' },
  cancelled:   { key:'req_status_cancelled',   color:C.danger,  bg:'var(--wt-tint-danger)',  icon:'❌' },
};

const PRIORITY = {
  high:   { key:'req_priority_high',   color:C.danger,  bg:'var(--wt-tint-danger)', icon:'🔴' },
  medium: { key:'req_priority_medium', color:C.warning, bg:'var(--wt-tint-warning)', icon:'🟡' },
  low:    { key:'req_priority_low',    color:C.success, bg:'var(--wt-tint-success)', icon:'🟢' },
};

const STEPS = [
  { key:'in_progress', tkey:'req_step_in_progress' },
  { key:'scoring',     tkey:'req_step_scoring' },
  { key:'reviewing',   tkey:'req_step_reviewing' },
  { key:'done',        tkey:'req_step_done' },
];

// Icon + màu cho từng loại hành động trong Timeline "Tiến trình"
const ACTIVITY_META = {
  request_created:          { icon:'➕', color:C.primary, bg:'var(--wt-tint-primary)' },
  request_assignee_added:   { icon:'🙋', color:'#17b26a', bg:'var(--wt-tint-success)' },
  request_assignee_removed: { icon:'↩️', color:C.warning, bg:'var(--wt-tint-warning)' },
  request_link_added:       { icon:'🔗', color:C.primary, bg:'var(--wt-tint-primary)' },
  request_link_removed:     { icon:'🔗', color:C.warning, bg:'var(--wt-tint-warning)' },
  request_scored:           { icon:'⭐', color:'#8e44ad', bg:'var(--wt-tint-violet)' },
  request_completed:        { icon:'✅', color:C.success, bg:'var(--wt-tint-success)' },
};
const ACTIVITY_DEFAULT_META = { icon:'📝', color:'var(--wt-text-3)', bg:'var(--wt-surface-3)' };

const FI = { width:'100%', padding:'8px 12px', border:'1.5px solid var(--wt-line)', borderRadius:8, fontSize:13, color:C.dark, outline:'none', boxSizing:'border-box', background:'var(--wt-surface)' };
const FL = { display:'block', fontSize:11, fontWeight:700, color:'var(--wt-text-3)', textTransform:'uppercase', letterSpacing:'0.4px', marginBottom:5 };

// Giá trị cho <input type="datetime-local">: giờ ĐỊA PHƯƠNG 'YYYY-MM-DDTHH:mm' (toISOString là giờ UTC → lệch 7 tiếng)
const toLocalInput = (v) => {
  if (!v) return '';
  const d = new Date(v); if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Link http(s) trong tin nhắn → bấm được (chỉ http/https, dựng bằng React nên không chèn được HTML)
const URL_RE = /(https?:\/\/[^\s<>"]+)/g;
// Link hiện gọn 1 dòng: tên miền + đường dẫn (cắt "…"), rê chuột thấy link đầy đủ
const shortUrl = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + (x.pathname === '/' ? '' : x.pathname); } catch { return u; } };
const Linkify = ({ text }) => String(text).split(URL_RE).map((part, i) =>
  i % 2 ? (
    <a key={i} href={part} target="_blank" rel="noopener noreferrer" title={part}
      style={{display:'inline-flex',verticalAlign:'middle',alignItems:'center',gap:5,maxWidth:'100%',margin:'2px 0',padding:'4px 9px',borderRadius:8,background:'var(--wt-surface)',border:'1px solid var(--wt-line)',color:C.primary,fontSize:11.5,fontWeight:600,textDecoration:'none',whiteSpace:'nowrap',boxSizing:'border-box'}}>
      <span style={{flexShrink:0}}>🔗</span>
      <span style={{overflow:'hidden',textOverflow:'ellipsis',minWidth:0}}>{shortUrl(part)}</span>
    </a>
  ) : part);

// uid: kèm chấm 🟢 online / 🟡 treo / ⚪ offline ở góc avatar
const Chip = ({color=C.primary,name='?',size=28,uid})=>{
  const ini=(name||'?').split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase();
  if (uid) return <WithPresence userId={uid} size={Math.max(7, Math.round(size*.34))}><Chip color={color} name={name} size={size}/></WithPresence>;
  return <div style={{width:size,height:size,borderRadius:'50%',flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',background:color,color:'#fff',fontSize:size>24?12:9,fontWeight:700}}>{ini}</div>;
};

// Badge nhỏ hiển thị vai trò Chính/Hỗ trợ trên chip người thực hiện
const RoleBadge = ({role, clickable, onClick}) => {
  const isSupport = role==='support';
  return (
    <span onClick={clickable?onClick:undefined}
      title={clickable ? 'Bấm để đổi vai trò' : undefined}
      style={{fontSize:9,fontWeight:700,padding:'1px 6px',borderRadius:6,marginLeft:2,
        background:isSupport?'var(--wt-tint-warning)':'var(--wt-tint-primary)',color:isSupport?C.warning:C.primary,
        cursor:clickable?'pointer':'default',whiteSpace:'nowrap',flexShrink:0}}>
      {isSupport?'🤝 Hỗ trợ':'⭐ Chính'}
    </span>
  );
};

// 2 nút ⭐ Chính / 🤝 Hỗ trợ — chọn vai trò rõ ràng (thay cho bấm vào nhãn nhỏ)
const RolePicker = ({value, onChange, mainDisabled, mainTitle, supportDisabled, supportTitle, size='md'}) => {
  const { t } = useTranslation();
  const pad = size==='sm' ? '2px 8px' : '4px 11px';
  const btn = (role, active, color, label, disabled, title) => (
    <button type="button" onClick={()=>!disabled&&onChange(role)} disabled={disabled} title={title||undefined}
      style={{padding:pad,border:'none',borderRadius:6,background:active?color:'transparent',color:active?'#fff':'var(--wt-text-3)',
        fontSize:11,fontWeight:700,cursor:disabled?'not-allowed':'pointer',opacity:disabled&&!active?.45:1,whiteSpace:'nowrap'}}>
      {label}
    </button>
  );
  return (
    <span style={{display:'inline-flex',gap:2,padding:2,borderRadius:8,background:'var(--wt-surface-2)',border:`1px solid ${C.border}`,flexShrink:0}}>
      {btn('main', value==='main', C.primary, `⭐ ${t('req_role_main','Chính')}`, mainDisabled, mainTitle)}
      {btn('support', value==='support', C.warning, `🤝 ${t('req_role_support','Hỗ trợ')}`, supportDisabled, supportTitle)}
    </span>
  );
};

const ALONE_MSG = 'CV chỉ có 1 người nên người này phải làm Chính — thêm người khác vào rồi mới chuyển sang Hỗ trợ.';

const LOCALE_MAP = { vi:'vi-VN', en:'en-US', ja:'ja-JP' };
const makeFmtDt = locale => d => {
  if (!d) return '—';
  const dt = new Date(d);
  return `${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')} · ${dt.toLocaleDateString(locale)}`;
};

// Đếm ngược deadline
// Đã nộp (chờ chấm / chờ duyệt / xong): trễ hay không tính theo GIỜ NỘP, không theo giờ hiện tại
const SUBMITTED = ['scoring','reviewing','done','archived'];
const isOverdueTask = (t2) => !!t2.deadline && !SUBMITTED.includes(t2.status) && t2.status!=='cancelled' && new Date(t2.deadline) < new Date();
const submittedLate = (t2) => !!(t2.deadline && t2.completed_at && new Date(t2.completed_at) > new Date(t2.deadline));

function Countdown({deadline, status, completedAt}) {
  const { t } = useTranslation();
  const submitted = SUBMITTED.includes(status);
  const ended = submitted || status==='cancelled';
  // Còn > 1 ngày chỉ hiện ngày/giờ/phút → cập nhật mỗi 30s là đủ
  const now = useNow(n => (new Date(deadline) - n > 86400000 ? 30000 : 1000), !ended);
  const diff = new Date(deadline) - now;
  if (submitted && completedAt && !['done','archived'].includes(status)) {
    const late = new Date(completedAt) > new Date(deadline);
    return <span style={{fontSize:11,fontWeight:700,color:late?C.danger:C.success,background:late?'var(--wt-tint-danger)':'var(--wt-tint-success)',padding:'3px 8px',borderRadius:6}}>
      {late ? `⚠ ${t('req_submitted_late','Nộp trễ')}` : `✅ ${t('req_submitted_ontime','Nộp đúng hạn')}`}</span>;
  }
  if (ended) return null;
  if (diff<=0) return <span style={{fontSize:11,fontWeight:700,color:C.danger,background:'var(--wt-tint-danger)',padding:'3px 8px',borderRadius:6}}>⚠ {t('late')}</span>;
  const d=Math.floor(diff/86400000), h=Math.floor(diff%86400000/3600000), m=Math.floor(diff%3600000/60000), s=Math.floor(diff%60000/1000);
  const color=diff<3600000?C.danger:diff<86400000?C.warning:C.success;
  const bg   =diff<3600000?'var(--wt-tint-danger)':diff<86400000?'var(--wt-tint-warning)':'var(--wt-tint-success)';
  const label=d>0?t('req_countdown_dhm',{d,h,m}):`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return <span style={{fontSize:11,fontWeight:700,color,background:bg,padding:'3px 8px',borderRadius:6}}>⏱ {label}</span>;
}

// Giờ công tự động: đếm lên liên tục kể từ started_at trong lúc đang làm, và đứng yên = khoảng thời gian thực
function WorkDuration({startedAt, completedAt, status}) {
  const { t } = useTranslation();
  const finished = ['scoring','reviewing','done','archived'].includes(status) && !!completedAt;
  const now = useNow(1000, !!startedAt && !finished);

  if (!startedAt) return <span style={{fontSize:12,color:'var(--wt-text-4)'}}>{t('req_not_started')}</span>;

  const endMs = finished ? new Date(completedAt).getTime() : now;
  const ms = Math.max(0, endMs - new Date(startedAt).getTime());
  const totalMin = Math.floor(ms/60000);
  const days = Math.floor(totalMin/1440);           // đủ 24h (1440 phút) = 1 ngày
  const h    = Math.floor((totalMin%1440)/60);       // giờ lẻ còn lại trong ngày hiện tại
  const m    = totalMin%60;
  const s    = Math.floor((ms%60000)/1000);

  if (finished) {
    const label = days>0
      ? t('req_hours_worked_total_days', { defaultValue:`{{d}} ngày {{h}}h {{m}}p`, d:days, h, m })
      : t('req_hours_worked_total', { defaultValue:`{{h}}h {{m}}p`, h, m });
    return <span style={{fontSize:13,fontWeight:700,color:C.success}}>✅ {label}</span>;
  }
  // Đang chạy trực tiếp — vẫn đếm giây, nhưng thêm "X ngày" phía trước nếu đã qua 24h.
  const liveLabel = days>0
    ? `${days} ${t('req_days_short','ngày')} ${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
    : `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return <span style={{fontSize:13,fontWeight:700,color:C.warning}}>⏱ {liveLabel}</span>;
}

// Mục có nút sổ ra / thu gọn — nhớ trạng thái từng mục (theo `id`) trên trình duyệt
const SEC_KEY = (id) => `req-sec-collapsed:${id}`;
function Section({id,icon,title,extra,children,defaultOpen=true}){
  const [open, setOpen] = useState(() => {
    try { const v = localStorage.getItem(SEC_KEY(id||title)); return v == null ? defaultOpen : v !== '1'; }
    catch { return defaultOpen; }
  });
  const toggle = () => setOpen(o => {
    try { localStorage.setItem(SEC_KEY(id||title), o ? '1' : '0'); } catch { /* trình duyệt chặn lưu */ }
    return !o;
  });
  return (
    <div style={{background:'var(--wt-surface)',borderRadius:10,border:`1.5px solid ${C.border}`,overflow:'hidden',marginBottom:14}}>
      <div onClick={toggle} role="button" aria-expanded={open} title={open ? 'Thu gọn' : 'Mở rộng'}
        style={{padding:'10px 14px',background:C.bg,borderBottom:open?`1px solid ${C.border}`:'none',display:'flex',alignItems:'center',gap:7,cursor:'pointer',userSelect:'none'}}>
        <span>{icon}</span>
        <div className="req-sec-title" style={{fontSize:13,fontWeight:700,color:C.dark,flex:1}}>{title}</div>
        {extra && <span className="req-sec-extra" onClick={e=>e.stopPropagation()} style={{display:'flex',alignItems:'center',flexShrink:0}}>{extra}</span>}
        <span style={{width:30,height:30,borderRadius:8,border:`1px solid ${C.border}`,background:'var(--wt-surface)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:11,color:'var(--wt-text-3)',flexShrink:0,
          transform:open?'rotate(0deg)':'rotate(-90deg)',transition:'transform .15s ease'}}>▼</span>
      </div>
      {open && <div style={{padding:'14px 16px'}}>{children}</div>}
    </div>
  );
}

// Chấm điểm RIÊNG từng người trong CV
const TASK_ROW = 'task';
function AssigneeScoring({ task, hint, tone = C.primary, bg = 'var(--wt-tint-primary)', border = 'var(--wt-tint-primary-bd)', actions }) {
  const { t } = useTranslation();
  const maxScore = useAuth(s => s.user?.features?.max_score) || 10;
  const perPerson = (task.assignees || []).length > 0;
  const people = perPerson ? task.assignees : [{ user_id: TASK_ROW, full_name: t('req_task_score', 'Điểm công việc'), score: task.score }];
  const [vals, setVals] = useState(() => Object.fromEntries(people.map(a => [a.user_id, a.score ?? task.score ?? ''])));
  const [err, setErr] = useState('');
  const setOne = (id, v) => { setVals(x => ({ ...x, [id]: v })); setErr(''); };
  const setAll = (v) => { setVals(Object.fromEntries(people.map(a => [a.user_id, v]))); setErr(''); };
  const valid = (v) => v !== '' && v != null && Number.isFinite(+v) && +v >= 0 && +v <= maxScore;
  const filled = people.filter(a => valid(vals[a.user_id])).length;
  const avg = filled ? people.reduce((s, a) => s + (valid(vals[a.user_id]) ? +vals[a.user_id] : 0), 0) / filled : null;

  // Trả về payload cho API, hoặc null nếu còn người chưa có điểm hợp lệ
  const collect = () => {
    if (!perPerson) {
      const v = vals[TASK_ROW] ?? '';
      if (v !== '' && !valid(v)) { setErr(t('req_score_range', { max: maxScore, defaultValue: `Điểm phải từ 0 đến ${maxScore}` })); return null; }
      return { score: v === '' ? undefined : +v };
    }
    const bad = people.find(a => !valid(vals[a.user_id]));
    if (bad) { setErr(t('req_score_missing_person', { name: bad.full_name, defaultValue: `Chưa nhập điểm hợp lệ (0–${maxScore}) cho ${bad.full_name}`, max: maxScore })); return null; }
    return { assignee_scores: people.map(a => ({ user_id: a.user_id, score: +vals[a.user_id] })) };
  };


  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, background: bg, padding: '14px 16px', borderRadius: 10, border: `1.5px solid ${border}` }}>
      {hint && <div style={{ fontSize: 12, color: 'var(--wt-text-3)' }}>{hint}</div>}

      {people.length > 1 && (
        <div className="req-quick" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingBottom: 8, borderBottom: `1px dashed ${border}` }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--wt-text-3)', flexBasis: '100%' }}>⚡ {t('req_score_all', 'Chấm nhanh cho tất cả')}:</span>
          {[...Array(Math.min(maxScore, 10) + 1).keys(), ...(maxScore > 10 ? [maxScore] : [])].map(n => (
            <button key={n} onClick={() => setAll(String(n))} style={{ width: 30, height: 28, borderRadius: 7, border: `1.5px solid ${C.border}`, background: 'var(--wt-surface)', color: 'var(--wt-text-2)', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}>{n}</button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {people.map(a => (
          <div key={a.user_id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 10px', borderRadius: 9, background: 'var(--wt-surface)', border: `1px solid ${valid(vals[a.user_id]) || !perPerson ? border : 'var(--wt-tint-danger-bd)'}` }}>
            {perPerson ? <Chip color={a.avatar_color || C.primary} name={a.full_name} size={28} /> : <span style={{ fontSize: 20 }}>🏆</span>}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: C.dark, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.full_name}</div>
              {perPerson && <div style={{ marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}><RoleBadge role={a.role} clickable={false} />{!!a.added_late && <span title={t('req_late_added_tip', 'Người này được thêm vào SAU KHI công việc đã nộp')} style={{display:'inline-flex',alignItems:'center',gap:3,padding:'1px 7px',borderRadius:20,background:'var(--wt-tint-danger)',border:'1px solid var(--wt-tint-danger-bd)',color:C.danger,fontSize:10,fontWeight:800,whiteSpace:'nowrap'}}>⚠️ {t('req_late_added', 'Thêm sau khi nộp')}</span>}</div>}
            </div>
            <input type="number" min="0" max={maxScore} step="0.5" value={vals[a.user_id] ?? ''} onChange={e => setOne(a.user_id, e.target.value)} placeholder="–"
              style={{ width: 62, textAlign: 'center', border: `2px solid ${valid(vals[a.user_id]) ? tone : 'var(--wt-line-strong)'}`, borderRadius: 9, padding: 5,
                fontSize: 16, fontWeight: 900, color: tone, background: 'var(--wt-surface)', outline: 'none' }} />
            <span style={{ fontSize: 12, color: 'var(--wt-text-4)' }}>/{maxScore}</span>
          </div>
        ))}
      </div>

      {err && <div style={{ fontSize: 12, color: C.danger, background: 'var(--wt-tint-danger)', padding: '6px 10px', borderRadius: 8 }}>⚠ {err}</div>}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, color: 'var(--wt-text-3)', visibility: perPerson ? 'visible' : 'hidden' }}>
          {t('req_scored_count', { n: filled, total: people.length, defaultValue: `Đã chấm ${filled}/${people.length} người` })}
          {avg != null && people.length > 1 && <> · {t('req_score_avg_task', 'Điểm CV (TB)')}: <b style={{ color: tone }}>{avg.toFixed(1)}</b></>}
        </span>
        <div style={{ flex: 1 }} />
        {actions(collect)}
      </div>
    </div>
  );
}

// Timeline "Tiến trình" — ai tạo
function ActivityTimeline({ taskId }) {
  const { t, i18n } = useTranslation();
  const fmtDt = makeFmtDt(LOCALE_MAP[i18n.language] || 'vi-VN');
  const [items, setItems]     = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get(`/requests/${taskId}/activity`)
      .then(r => setItems(r.data.data || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [taskId]);

  if (loading) return <div style={{fontSize:12,color:'var(--wt-text-4)',padding:'4px 0'}}>⏳</div>;
  if (!items.length) return <div style={{fontSize:12,color:'var(--wt-text-4)',padding:'4px 0'}}>{t('req_activity_empty', { defaultValue: 'Chưa có hoạt động nào được ghi lại.' })}</div>;

  // Hàng ngang, cuộn được nếu dài — mỗi bước là 1 icon + mô tả rút gọn
  return (
    <div style={{display:'flex',alignItems:'flex-start',gap:6,overflowX:'auto',padding:'4px 2px 8px'}}>
      {items.map((item,i)=>{
        const baseMeta = ACTIVITY_META[item.action_type] || ACTIVITY_DEFAULT_META;
        const isLast = i===items.length-1;
        // Thêm người thực hiện: ghi rõ TỰ NHẬN (người đó tự bấm nhận) hay ĐƯỢC CHỈ ĐỊNH (người khác giao)
        let how = null;
        if (item.action_type==='request_assignee_added') {
          let md = item.metadata;
          if (typeof md==='string') { try { md = JSON.parse(md); } catch { md = null; } }
          const self = !!md?.self_assigned || (md?.added_user_id!=null && +md.added_user_id===item.actor_id);
          how = md?.late
            ? { label:`⚠️ ${t('req_late_added','Thêm sau khi nộp')}`, color:C.danger, bg:'var(--wt-tint-danger)', icon:'⚠️' }
            : self
            ? { label:`🙋 ${t('req_act_self','Tự nhận')}`, color:'#17b26a', bg:'var(--wt-tint-success)' }
            : { label:`👉 ${t('req_act_direct','Được chỉ định')}`, color:C.primary, bg:'var(--wt-tint-primary)', icon:'👉' };
        }
        const meta = how?.icon ? { ...baseMeta, icon:how.icon, bg:how.bg } : baseMeta;
        return (
          <div key={item.id} style={{display:'flex',alignItems:'flex-start',gap:6,flexShrink:0}}>
            <div title={item.description} style={{display:'flex',flexDirection:'column',alignItems:'center',width:96,flexShrink:0}}>
              <div style={{width:28,height:28,borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center',fontSize:13,background:meta.bg,flexShrink:0}}>{meta.icon}</div>
              {how && <span style={{marginTop:5,padding:'1px 7px',borderRadius:20,background:how.bg,color:how.color,fontSize:9.5,fontWeight:800,whiteSpace:'nowrap'}}>{how.label}</span>}
              {/* width 100% + ngắt giữa chữ: tên file / link dài không dấu cách không tràn sang bước bên cạnh */}
              <div style={{width:'100%',overflowWrap:'anywhere',wordBreak:'break-word',fontSize:10,color:C.dark,textAlign:'center',marginTop:5,lineHeight:1.35,display:'-webkit-box',WebkitLineClamp:2,WebkitBoxOrient:'vertical',overflow:'hidden'}}>{item.description}</div>
              <div style={{fontSize:9,color:'var(--wt-text-4)',marginTop:3,whiteSpace:'nowrap'}}>{fmtDt(item.created_at)}</div>
            </div>
            {!isLast && <div style={{fontSize:14,color:'var(--wt-text-4)',flexShrink:0,marginTop:5}}>→</div>}
          </div>
        );
      })}
    </div>
  );
}

export default function RequestsPage() {
  const { t, i18n } = useTranslation();
  const { user, hasPerm } = useAuth();
  const [searchParams] = useSearchParams();
  const isLeader = hasPerm('req.leader','req.manager'); // theo trang Phân quyền
  const isAssistant = user?.role === 'assistant'; // Trợ lý Leader: chỉ tạo CV thay Leader cho nhóm mình
  // ô "Điểm dự kiến" khi tạo CV — máy chủ tính theo 🔐 Phân quyền (bản cũ của máy chủ chưa gửi → như trước)
  const canCreateScore = user?.features?.create_score ?? !isAssistant;
  const canCreate = hasPerm('req.create');
  const currentLocale = LOCALE_MAP[i18n.language] || 'vi-VN';
  const now = useNow(60000); // nhãn "Mới" (tạo trong 24h) tự hết hạn, không gọi Date.now() lúc vẽ

  const [tasks,   setTasks]   = useState([]);
  const [groups,  setGroups]  = useState([]);
  const [users,   setUsers]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter,  setFilter]  = useState('all');
  const [sortBy,  setSortBy]  = useState(() => { try { return localStorage.getItem('req-sort') || 'newest'; } catch { return 'newest'; } });
  const changeSort = (v) => { setSortBy(v); try { localStorage.setItem('req-sort', v); } catch { /* trình duyệt chặn lưu */ } };
  const [scope,   setScope]   = useState('all'); // all | mine (tôi làm) | created (tôi tạo/giao)
  const [search,  setSearch]  = useState('');
  const [selected,setSelected]= useState(
    canCreate && searchParams.get('create')==='1' ? 'new' :
    searchParams.get('id') ? {id:+searchParams.get('id')} : null
  );

  useEffect(()=>{
    Promise.all([api.get('/requests'), api.get('/groups'), api.get('/users')])
      .then(([t,g,u])=>{ setTasks(t.data.data||[]); setGroups(g.data.data||[]); setUsers(u.data.data||[]); })
      .catch(console.error).finally(()=>setLoading(false));
  },[]);

  const reload = async () => {
    const {data} = await api.get('/requests');
    // console.log('[DEBUG reload] tasks fetched:', data.data?.length, '| ids:', data.data?.map(t=>t.id));
    setTasks(data.data||[]);
  };

  // 📡 Realtime — tự cập nhật danh sách khi có CV mới/đổi trạng thái/gán người..
  useEffect(()=>{
    if (!user?.id) return;
    // chỉ hỏi lại các CV vừa đổi (lib/liveRequests.js); nối lại sau rớt mạng / quá nhiều thay đổi → tải lại toàn bộ
    return onRealtime('requests:updated', async (events) => {
      clearApiCache();
      const ch = await fetchChanged(events);
      if (ch.full) return reload();
      setTasks(prev => mergeRows(prev, ch.rows, ch.ids));
    });
  }, [user?.id]);

  // Trợ lý Leader chỉ chọn được nhóm mình thuộc và người trong các nhóm đó (server cũng kiểm tra lại)
  const myGroupIds = new Set((user?.groups || []).map(g => g.id));
  const myGroups = isAssistant ? groups.filter(g => myGroupIds.has(g.id)) : groups;
  const myMemberIds = new Set(myGroups.flatMap(g => (g.members || []).map(m => m.id)));
  const myUsers = isAssistant ? users.filter(u => myMemberIds.has(u.id)) : users;

  // Trang Requests chỉ gồm CV LIÊN QUAN ĐẾN MÌNH (mình làm hoặc mình tạo/giao) — mọi CV của công ty xem ở Board
  const relationOf = (t2) =>
    (t2.assignees||[]).some(a=>a.user_id===user?.id) ? 'mine'
    : t2.created_by===user?.id ? 'created' : null;
  const visibleTasks = tasks.filter(t2 => relationOf(t2));
  const scopeCount = (k) => visibleTasks.filter(t2=>relationOf(t2)===k).length;

  const filtered = visibleTasks
    .filter(t=>{
      if (scope!=='all' && relationOf(t)!==scope) return false;
      if (filter!=='all' && t.status!==filter) return false;
      if (search && !t.title.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    })
    .sort((a,b)=>{
      if (sortBy==='newest') return new Date(b.created_at) - new Date(a.created_at);
      if (sortBy==='oldest') return new Date(a.created_at) - new Date(b.created_at);
      const doneA = ['done','cancelled'].includes(a.status);
      const doneB = ['done','cancelled'].includes(b.status);
      if (doneA !== doneB) return doneA ? 1 : -1;
      if (a.deadline && b.deadline) return new Date(a.deadline) - new Date(b.deadline);
      if (a.deadline) return -1;
      if (b.deadline) return 1;
      return new Date(b.created_at) - new Date(a.created_at);
    });

  const counts = {};
  visibleTasks.forEach(t=>{ counts[t.status]=(counts[t.status]||0)+1; });

  return (
    <div className="req-root" style={{flex:1,display:'flex',overflow:'hidden',background:'var(--wt-surface)',minWidth:0}}>
      <style>{`
        .req-root { box-sizing: border-box; }
        .req-root *, .req-root *::before, .req-root *::after { box-sizing: border-box; }
        .req-root button { -webkit-tap-highlight-color: transparent; touch-action: manipulation; transition: transform .1s ease, background .15s, color .15s, border-color .15s; }
        .req-root button:active { transform: scale(0.96); }
        .req-root .req-list-item { -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
        .req-root .req-list-item:active { background: var(--wt-tint-primary) !important; }
        .req-root *:focus-visible { outline: 2px solid ${C.primary}; outline-offset: 2px; border-radius: 4px; }
        .req-typing-dots { display: inline-flex; gap: 3px; flex-shrink: 0; }
        .req-typing-dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--wt-text-4); animation: reqTyping 1.2s infinite ease-in-out; }
        .req-typing-dots i:nth-child(2) { animation-delay: .15s; } .req-typing-dots i:nth-child(3) { animation-delay: .3s; }
        @keyframes reqTyping { 0%, 60%, 100% { opacity: .3; transform: translateY(0); } 30% { opacity: 1; transform: translateY(-3px); } }
        @media (hover: none) and (pointer: coarse) { .req-root input, .req-root select, .req-root textarea { font-size: 16px !important; } }
        .req-root ::-webkit-scrollbar { width: 8px; height: 8px; }
        .req-root ::-webkit-scrollbar-track { background: transparent; }
        .req-root ::-webkit-scrollbar-thumb { background: var(--wt-scroll); border-radius: 8px; }
        .req-root ::-webkit-scrollbar-thumb:hover { background: var(--wt-line-strong); }
        @media (prefers-reduced-motion: reduce) {
          .req-root, .req-root * { animation: none !important; transition: none !important; }
        }
        .req-root .req-back { display: none; }
        .req-root .req-sec-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .req-root .req-chips { display: flex; gap: 4px; flex-wrap: wrap; }

        /* ── Tablet (≤ 1180px): đang mở 1 CV thì chi tiết chiếm hết chiều ngang, ẩn danh sách ── */
        @media (max-width: 1180px) {
          .req-root .req-list-selected { display: none !important; }
          .req-root .req-list-panel { width: 100% !important; flex: 1 1 auto !important; }
          .req-root .req-empty-detail { display: none !important; } /* chưa chọn CV → danh sách chiếm hết chiều ngang */
          .req-root .req-back { display: inline-flex; }
          .req-root .req-chat-panel { width: 320px !important; }
        }

        /* ── Điện thoại & tablet dọc (≤ 900px): xếp dọc, cuộn 1 lần cho cả trang chi tiết ── */
        @media (max-width: 900px) {
          .req-root .req-detail-body { flex-direction: column !important; overflow-y: auto !important; overflow-x: hidden !important; -webkit-overflow-scrolling: touch; }
          .req-root .req-form-panel { border-right: none !important; border-bottom: 1.5px solid ${C.border} !important; overflow: visible !important; }
          .req-root .req-form-scroll { flex: none !important; overflow: visible !important; padding: 12px !important; }
          .req-root .req-form-footer { position: sticky; bottom: 0; z-index: 5; box-shadow: 0 -6px 16px rgba(15,23,41,.06); }
          .req-root .req-chat-panel { width: 100% !important; flex-shrink: 0 !important; height: min(460px, 70vh) !important; }
          .req-root .req-detail-topbar { flex-wrap: wrap !important; padding: 8px 12px !important; row-gap: 8px !important; }
          .req-root .req-detail-crumb { flex-basis: 100% !important; font-size: 14px !important; }
          .req-root .req-detail-crumb .req-crumb-root { display: none !important; }
          .req-root .req-steps-bar { padding: 8px 12px !important; flex-wrap: nowrap !important; overflow-x: auto !important; scrollbar-width: none; }
          .req-root .req-steps-bar::-webkit-scrollbar { display: none; }
          .req-root .req-steps-bar > div { flex-shrink: 0; }
          .req-root .req-filter-toolbar { padding: 8px 10px !important; }
          .req-root .req-chips > button { flex-shrink: 0; padding: 6px 12px !important; font-size: 12px !important; }
          .req-root .req-list-item { padding: 14px !important; }
          .req-root .req-sec-extra { display: none !important; }
        }
        @media (max-width: 480px) {
          .req-root .req-del-label { display: none; }
          .req-root .req-score-row { flex-wrap: wrap; }
          .req-root .req-quick { gap: 4px !important; }
          .req-root .req-quick > button { width: 34px !important; height: 34px !important; }
        }
      `}</style>

      {/* LEFT: List */}
      <div className={`req-list-panel${selected ? ' req-list-selected' : ''}`} style={{flex:selected?'0 0 300px':'1 1 auto',minWidth:0,display:'flex',flexDirection:'column',borderRight:`1.5px solid ${C.border}`,overflow:'hidden'}}>
        <div style={{padding:'12px 16px',borderBottom:`1px solid ${C.border}`,display:'flex',alignItems:'center',gap:8,background:'var(--wt-surface)',flexShrink:0}}>
          <div style={{fontSize:14,fontWeight:800,color:C.dark,flex:1}}>📨 {t('requests')}</div>
          {canCreate&&<button onClick={()=>setSelected('new')} style={{padding:'6px 12px',borderRadius:7,border:'none',background:C.primary,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>➕ {t('create')}</button>}
        </div>

        <div className="req-filter-toolbar" style={{padding:'8px 12px',borderBottom:`1px solid ${C.border}`,background:C.bg,flexShrink:0}}>
          <div style={{display:'flex',gap:6,marginBottom:8,minWidth:0}}>
            <input value={search} onChange={e=>setSearch(e.target.value)} placeholder={`🔍 ${t('req_search_title')}`}
              style={{...FI,padding:'6px 10px',fontSize:12,flex:1,minWidth:0}}/>
            <select value={sortBy} onChange={e=>changeSort(e.target.value)} title={t('req_sort','Sắp xếp')} aria-label={t('req_sort','Sắp xếp')}
              style={{...FI,width:'auto',flexShrink:0,padding:'6px 8px',fontSize:12,fontWeight:600,cursor:'pointer'}}>
              <option value="newest">🆕 {t('req_sort_newest','Mới nhất')}</option>
              <option value="oldest">📜 {t('req_sort_oldest','Cũ nhất')}</option>
              <option value="deadline">⏰ {t('req_sort_deadline','Deadline gần nhất')}</option>
            </select>
          </div>
          <div className="req-chips" style={{marginBottom:6}}>
            {[['all',`📋 ${t('req_scope_all','Tất cả')}`,visibleTasks.length],['mine',`🧑‍💻 ${t('req_scope_mine','Tôi làm')}`,scopeCount('mine')],['created',`✍️ ${t('req_scope_created','Tôi giao')}`,scopeCount('created')]].map(([k,l,c])=>(
              <button key={k} onClick={()=>setScope(k)} style={{padding:'4px 11px',borderRadius:8,fontSize:11.5,fontWeight:700,cursor:'pointer',border:`1.5px solid ${scope===k?C.dark:C.border}`,background:scope===k?C.dark:'var(--wt-surface)',color:scope===k?'var(--wt-surface)':'var(--wt-text-2)'}}>
                {l} <span style={{opacity:.7}}>{c}</span>
              </button>
            ))}
          </div>
          <div className="req-chips">
            {[['all',t('req_filter_all'),visibleTasks.length],['pending',t('req_filter_pending'),counts.pending||0],['assigned',t('req_filter_assigned'),counts.assigned||0],['in_progress',t('req_filter_in_progress'),counts.in_progress||0],['scoring',t('req_filter_scoring'),counts.scoring||0],['done',t('req_filter_done'),counts.done||0]].map(([k,l,c])=>(
              <button key={k} onClick={()=>setFilter(k)} style={{padding:'3px 10px',borderRadius:15,fontSize:11,fontWeight:600,cursor:'pointer',border:`1.5px solid ${filter===k?C.primary:C.border}`,background:filter===k?C.primary:'var(--wt-surface)',color:filter===k?'#fff':'var(--wt-text-3)'}}>
                {l} {c>0&&<span style={{opacity:.7}}>{c}</span>}
              </button>
            ))}
          </div>
        </div>

        <div style={{flex:1,overflowY:'auto'}}>
          {loading&&<div style={{textAlign:'center',padding:32,color:'var(--wt-text-4)'}}>⏳</div>}
          {filtered.map(t2=>{
            const st=STATUS[t2.status]||STATUS.pending;
            const pr=PRIORITY[t2.priority]||PRIORITY.medium;
            const isActive=selected?.id===t2.id;
            const overdue=isOverdueTask(t2) || (SUBMITTED.includes(t2.status) && submittedLate(t2));
            const timeLeft = t2.deadline ? new Date(t2.deadline)-new Date() : null;
            const isUrgent = t2.deadline && !SUBMITTED.includes(t2.status) && t2.status!=='cancelled' && timeLeft<3600000;
            const isNew = t2.created_at && (now-new Date(t2.created_at).getTime()) < 24*60*60*1000;
            return (
              <LinkCard key={t2.id} href={`/requests?id=${t2.id}`} className="req-list-item" onOpen={()=>setSelected(t2)}
                style={{padding:'12px 14px',borderBottom:`1px solid var(--wt-surface-3)`,cursor:'pointer',background:isActive?'var(--wt-tint-primary)':'transparent',borderLeft:`3px solid ${isActive?C.primary:'transparent'}`}}
                onMouseEnter={e=>{if(!isActive)e.currentTarget.style.background='var(--wt-surface-2)';}}
                onMouseLeave={e=>{if(!isActive)e.currentTarget.style.background='transparent';}}>
                <div style={{display:'flex',alignItems:'center',gap:6,marginBottom:5}}>
                  <span style={{fontSize:11,fontWeight:700,padding:'2px 7px',borderRadius:8,background:pr.bg,color:pr.color}}>{pr.icon}</span>
                  {isNew&&<span style={{fontSize:9,fontWeight:800,padding:'2px 6px',borderRadius:6,background:'#8e44ad',color:'#fff',whiteSpace:'nowrap'}}>🆕 {t('req_new_badge')}</span>}
                  {isUrgent&&<span style={{fontSize:9,fontWeight:800,padding:'2px 6px',borderRadius:6,background:C.danger,color:'#fff',whiteSpace:'nowrap'}}>⚠️ {t('req_urgent_badge')}</span>}
                  <div style={{flex:1,fontSize:13,fontWeight:700,color:C.dark,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{t2.title}</div>
                  <span style={{fontSize:10,fontWeight:700,padding:'2px 7px',borderRadius:8,background:st.bg,color:st.color,whiteSpace:'nowrap'}}>{st.icon} {t(st.key)}</span>
                </div>
                <div style={{display:'flex',alignItems:'center',gap:8,fontSize:11,color:'var(--wt-text-4)',flexWrap:'wrap'}}>
                  {(()=>{ const rel=relationOf(t2); const b={
                      mine:    { txt:`🧑‍💻 ${t('req_rel_mine','Bạn làm')}`, col:C.success, bg:'var(--wt-tint-success)' },
                      created: (t2.assignees||[]).length
                        ? { txt:`✍️ ${t('req_rel_assigned','Bạn giao')}`, col:C.primary, bg:'var(--wt-tint-primary)' }
                        : { txt:`✍️ ${t('req_rel_unassigned','Bạn tạo · chưa giao ai')}`, col:C.warning, bg:'var(--wt-tint-warning)' },
                    }[rel];
                    return b ? <span style={{fontSize:10,fontWeight:800,padding:'1px 7px',borderRadius:6,background:b.bg,color:b.col,whiteSpace:'nowrap'}}>{b.txt}</span> : null; })()}
                  <span>👤 {t2.creator_name}</span>
                  {t2.deadline&&<span style={{color:overdue?C.danger:'var(--wt-text-4)'}}>⏰ {new Date(t2.deadline).toLocaleDateString(currentLocale)}</span>}
                  {t2.deadline&&<Countdown deadline={t2.deadline} status={t2.status} completedAt={t2.completed_at}/>}
                  {t2.assignees?.length>0&&<div style={{display:'flex',gap:2,marginLeft:'auto'}}>{t2.assignees.slice(0,3).map(a=><Chip key={a.user_id} color={a.avatar_color||C.primary} name={a.full_name||'?'} size={18}/>)}</div>}
                </div>
              </LinkCard>
            );
          })}
          {!loading&&!filtered.length&&<div style={{textAlign:'center',padding:40,color:'var(--wt-text-4)',fontSize:13}}>{t('req_no_tasks')}</div>}
        </div>
      </div>

      {/* RIGHT: Detail / Create */}
      {selected==='new'&&<CreatePanel groups={myGroups} users={myUsers} canScore={canCreateScore} ownGroupOnly={isAssistant} onClose={()=>setSelected(null)} onSaved={async newId=>{
        await reload();
        if(newId){const{data}=await api.get(`/requests/${newId}`);setSelected(data.data);}
        else setSelected(null);
      }}/>}
      {selected&&selected!=='new'&&<DetailPanel key={selected.id} taskId={selected.id} users={myUsers} isLeader={isLeader} user={user} onClose={()=>setSelected(null)} onSaved={async updated=>{await reload();setSelected(updated||null);}}/>}
      {!selected&&(
        <div className="req-empty-detail" style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',background:C.bg,flexDirection:'column',gap:10}}>
          <div style={{fontSize:40}}>📨</div>
          <div style={{fontSize:14,color:'var(--wt-text-4)'}}>{t('req_no_task_selected')}</div>
          {canCreate&&<button onClick={()=>setSelected('new')} style={{padding:'8px 20px',borderRadius:8,border:'none',background:C.primary,color:'#fff',fontSize:13,fontWeight:600,cursor:'pointer',marginTop:4}}>➕ {t('req_create_new')}</button>}
        </div>
      )}
    </div>
  );
}

// ── Detail Panel ──
function DetailPanel({taskId,users,isLeader,user,onClose,onSaved}){
  const { t, i18n } = useTranslation();
  const fmtDt = makeFmtDt(LOCALE_MAP[i18n.language] || 'vi-VN');
  const [task,    setTask]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState(false);
  const [comment, setComment] = useState('');
  const [showAddUser, setShowAddUser] = useState(false);
  const [pendingRole, setPendingRole] = useState('main');
  const canPickRole = useAuth(s => s.user?.role==='admin' || !!s.user?.features?.assign_roles);
  const multiMain = useAuth(s => !!s.user?.features?.multi_main);
  // 🔀 Quy trình CV yêu cầu (Admin chỉnh): ẩn bước bị tắt trên thanh tiến trình, đổi chữ nút cho đúng
  const reqFlow = useAuth(s => s.user?.features?.req_flow) || { prelim: 'auto', final: 'manager' };
  const flowSteps = STEPS.filter(s => !(s.key === 'scoring' && reqFlow.prelim === 'off') && !(s.key === 'reviewing' && reqFlow.final === 'off'));
  const [attachFile, setAttachFile]   = useState(null);
  const [sendingMsg, setSendingMsg]   = useState(false);
  const feedRef = useRef();
  const chatFileRef = useRef();
  // Đếm mỗi lần loadTask() chạy — dùng làm key ép ActivityTimeline tự tải lại
  const [activityTick, setActivityTick] = useState(0);

  const hasPerm = useAuth(s => s.hasPerm);
  const isAdmin = hasPerm('req.manager'); // quyền Manager trong CV (trang Phân quyền)
  const isSuper = user?.role === 'admin'; // Admin: đổi trạng thái tùy ý, sửa điểm cả khi đã hoàn thành
  // nút Xóa: máy chủ tính theo đúng luật xóa (tab 🔐 Phân quyền) cho từng CV → tắt quyền là ẩn nút.
  // Chưa chỉnh gì ở Phân quyền → hiện như cũ (Manager/Admin)
  const canDelete = task?.can_delete ?? (isSuper || hasPerm('req.delete'));


  // quiet: tải lại ngầm khi người khác nhắn / sửa (không thay cả khung bằng ⏳, giữ chỗ đang cuộn nếu đang đọc tin cũ)
  //  Nhiều nguồn cùng gọi (mình lưu, người khác sửa, tin nhắn mới…) → chỉ nhận kết quả của lần gọi MỚI NHẤT,
  //  tránh bản tải chậm về sau đè lên bản mới hơn. Trả về CV vừa tải (null nếu lỗi / đã có lần tải mới hơn).
  const loadSeq = useRef(0);
  const loadTask = async(quiet=false)=>{
    const seq = ++loadSeq.current;
    if (!quiet) setLoading(true);
    const f = feedRef.current, atBottom = !f || f.scrollHeight - f.scrollTop - f.clientHeight < 80;
    try{
      const{data}=await api.get(`/requests/${taskId}`, quiet ? { cache: false } : undefined);
      if (seq !== loadSeq.current) return null;
      setTask(data.data);
      setActivityTick(n=>n+1);
      if (!quiet || atBottom) setTimeout(()=>feedRef.current?.scrollTo(0,feedRef.current.scrollHeight),100);
      return data.data;
    }catch(e){ console.error(e); return null; }
    finally{ if (!quiet && seq === loadSeq.current) setLoading(false); }
  };
  useEffect(()=>{ loadTask(); },[taskId]); // eslint-disable-line react-hooks/exhaustive-deps
  // 📡 Realtime: người khác sửa / nhắn tin → tải lại ngầm · CV bị xóa → đóng · "… đang nhắn"
  const { typerNames, typingInput, stopTyping } = useTaskRoom(taskId, user?.id, { onChanged: () => loadTask(true), onDeleted: onClose });

  // Mọi thao tác GHI đi qua run(): đang chạy thì bỏ qua lần bấm tiếp (chống bấm 2 lần → gửi 2 lần),
  // xong thì tải lại ngầm và báo trang danh sách bằng bản CV MỚI vừa tải.
  const busy = useRef(false);
  const run = async (fn, { reload = true, success } = {})=>{
    if (busy.current) return false;
    busy.current = true; setSaving(true);
    try{
      await fn();
      if (success) notify(success, 'success');
      if (reload) { const fresh = await loadTask(true); onSaved?.(fresh || task); }
      return true;
    }catch(e){ notify(e); if (reload) loadTask(true); return false; }
    finally{ busy.current = false; setSaving(false); }
  };
  const save = (updates)=>run(()=>api.put(`/requests/${taskId}`,updates));

  const sending = useRef(false); // Enter bấm nhanh 2 lần → chỉ gửi 1 tin (state sendingMsg chưa kịp cập nhật)
  const sendComment = async()=>{
    if(sending.current || (!comment.trim() && !attachFile)) return;
    sending.current = true;
    stopTyping();
    setSendingMsg(true);
    try{
      if (attachFile) {
        const form = new FormData();
        form.append('content', comment);
        form.append('file', attachFile);
        await api.post(`/requests/${taskId}/comments`, form, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      } else {
        await api.post(`/requests/${taskId}/comments`,{content:comment});
      }
      setComment('');
      setAttachFile(null);
      loadTask(true);
    }
    catch(e){notify(e);}
    finally{ sending.current = false; setSendingMsg(false); }
  };

  const pickChatFile = e=>{
    const f = e.target.files[0];
    if (f) setAttachFile(f);
    e.target.value = '';
  };

  const chatFileIcon = (name)=>{
    const ext = (name||'').split('.').pop().toLowerCase();
    if (['jpg','jpeg','png','gif'].includes(ext)) return '🖼';
    if (ext==='pdf') return '📄';
    if (['doc','docx'].includes(ext)) return '📝';
    if (['xls','xlsx'].includes(ext)) return '📊';
    if (['zip','rar'].includes(ext)) return '🗜';
    if (['mp4','mov'].includes(ext)) return '🎬';
    return '📎';
  };

  const CHAT_BASE = (import.meta.env.VITE_API_URL||'http://localhost:3001/api').replace('/api','');
  const resolveFileUrl = (url)=> url && url.startsWith('/') ? CHAT_BASE + url : url;

  const addAssignee = async (uid, role='main')=>{
    if (await run(()=>api.post(`/requests/${taskId}/assign`,{user_id:uid,role}))) setShowAddUser(false);
  };

  const removeAssignee = async uid=>{
    await run(()=>api.delete(`/requests/${taskId}/assign/${uid}`));
  };

  // Mỗi CV chỉ 1 người làm CHÍNH — chọn người khác làm chính thì người cũ tự sang hỗ trợ
  const toggleAssigneeRole = async (a)=>{
    const newRole = a.role==='support' ? 'main' : 'support';
    if (newRole==='support' && (task.assignees||[]).length===1)
      return toast({ kind:'warning', title:t('req_need_one_main_title','Cần ít nhất 1 người làm Chính'), note:t('req_alone_main', ALONE_MSG) });
    await run(()=>api.put(`/requests/${taskId}/assign/${a.user_id}/role`,{role:newRole}));
  };

  const claimTask = async()=>{
    await run(()=>api.post(`/requests/${taskId}/claim`),
      { success: t('req_self_assign_success', { defaultValue: 'Bạn đã nhận và bắt đầu công việc thành công.' }) });
  };

  const deleteTask = async()=>{
    const scoreWarn = (task.assignees||[]).length && task.score!=null ? t('req_delete_score_warn') : '';
    if (!(await confirmDialog({ title:t('req_delete_confirm'), details:[['CV', task.title]], text:scoreWarn, kind:'danger', confirmLabel:t('delete') }))) return;
    await run(async()=>{ await api.delete(`/requests/${taskId}`); clearApiCache(); await onSaved?.(null); onClose(); }, { reload: false });
  };
  // Admin đổi thẳng trạng thái; quay về chờ / đang làm thì xóa giờ hoàn thành
  const changeStatus = async (status)=>{
    if (status===task.status) return;
    if (!(await confirmDialog({ kind:'warning', icon:'🔄', title:t('req_status_change_confirm',{ s: t(STATUS[status].key) }),
      details:[['CV', task.title], [t('req_status_col'), `${t((STATUS[task.status]||STATUS.pending).key)} → ${t(STATUS[status].key)}`]] }))) return;
    save({ status, ...(['pending','assigned','in_progress'].includes(status) ? { completed_at:null } : null) });
  };

  // ↩️ Lỡ nộp khi chưa xong → kéo về "Đang làm" (máy chủ chỉ cho khi chưa ai chấm điểm — task.can_recall)
  const recall = async()=>{
    if (!(await confirmDialog({ kind:'warning', icon:'↩️', title:t('req_recall_q'), details:[['CV', task.title]], text:t('req_recall_note'), confirmLabel:t('req_recall') }))) return;
    await run(()=>api.post(`/requests/${taskId}/recall`), { success: t('req_recall_done') });
  };
  const markDone = async()=>{
    // hỏi lại cho đỡ bấm lộn (lỡ nộp vẫn còn nút ↩️ Thu hồi khi chưa ai chấm)
    if (!(await confirmDialog({ kind:'success', icon:'✅', title:t('req_submit_q'), details:[['CV', task.title]], confirmLabel:t('req_submit_done') }))) return;
    // ⚠️ CV do MANAGER tạo: bỏ bước Leader chấm, nộp thẳng lên Manager duyệt
    const skipLeaderStep = task.creator_role === 'manager';
    await save({status: skipLeaderStep ? 'reviewing' : 'scoring'});
  };

  if(loading) return <div style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',color:'var(--wt-text-4)'}}>⏳</div>;
  if(!task)   return <div style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center',color:'var(--wt-text-4)'}}>{t('req_not_found')}</div>;

  const st=STATUS[task.status]||STATUS.pending;
  const pr=PRIORITY[task.priority]||PRIORITY.medium;
  const isCreator  = task.created_by === user?.id;
  const isAssignee = (task.assignees||[]).some(a=>a.user_id===user?.id);
  const canManageAssignees = (isAdmin||isCreator) && !['done','cancelled'].includes(task.status);
  const overdue=isOverdueTask(task) || (SUBMITTED.includes(task.status) && submittedLate(task));
  const existingIds=new Set((task.assignees||[]).map(a=>a.user_id));
  const chatItems=task.comments||[];
  const hasPeople=(task.assignees||[]).length>0;
  const mainPerson=(task.assignees||[]).find(a=>a.role==='main');
  const hasMain=!!mainPerson;
  const mainLocked=hasMain && !multiMain; // chỉ 1 người chính → đã có thì không thêm "chính" được
  const peopleKey=(task.assignees||[]).map(a=>`${a.user_id}:${a.score??''}`).join(',')+`|${task.score??''}`;
  // Điểm từng người (riêng nếu có, không thì điểm chung của CV)
  const personScores = hasPeople && (
    <div style={{display:'flex',flexWrap:'wrap',gap:6,marginTop:8}}>
      {task.assignees.map(a=>{
        const sc = a.score ?? task.score;
        return (
          <span key={a.user_id} style={{display:'flex',alignItems:'center',gap:6,fontSize:12,color:'var(--wt-text-2)',background:'var(--wt-surface)',border:`1px solid ${C.border}`,padding:'4px 6px 4px 4px',borderRadius:14}}>
            <Chip color={a.avatar_color||C.primary} name={a.full_name} size={20} uid={a.user_id}/>
            {a.full_name}<RoleBadge role={a.role} clickable={false}/>
            <b style={{color:sc!=null?C.success:'var(--wt-text-4)',marginLeft:2}}>{sc!=null?`${+sc}đ`:'—'}</b>
          </span>
        );
      })}
    </div>
  );

  return (
    <div style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}}>

      {/* Topbar */}
      <div className="req-detail-topbar" style={{padding:'10px 18px',borderBottom:`1px solid ${C.border}`,display:'flex',alignItems:'center',gap:8,background:'var(--wt-surface)',flexShrink:0}}>
        <div className="req-detail-crumb" style={{flex:1,fontSize:13,color:'var(--wt-text-3)',display:'flex',alignItems:'center',gap:5,minWidth:0}}>
          <button className="req-back" onClick={onClose} aria-label={t('back','Quay lại')}
            style={{alignItems:'center',justifyContent:'center',width:34,height:34,borderRadius:9,border:`1.5px solid ${C.border}`,background:'var(--wt-surface)',color:C.primary,fontSize:18,fontWeight:700,cursor:'pointer',flexShrink:0}}>‹</button>
          <span className="req-crumb-root" style={{color:C.primary,cursor:'pointer',whiteSpace:'nowrap'}} onClick={onClose}>📨 {t('requests')}</span>
          <span className="req-crumb-root" style={{color:'var(--wt-text-4)'}}>›</span>
          <span style={{color:C.dark,fontWeight:700,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{task.title}</span>
        </div>
        <span style={{fontSize:11,fontWeight:700,padding:'3px 10px',borderRadius:8,background:st.bg,color:st.color,whiteSpace:'nowrap'}}>{st.icon} {t(st.key)}</span>
        {(() => {
          if (task.status==='pending' && !isLeader) {
            return <button onClick={claimTask} style={{padding:'6px 12px',borderRadius:7,border:'none',background:C.primary,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>🙋 {t('req_claim_task')}</button>;
          }
          if (task.status==='assigned' && isAssignee && !isAdmin) {
            return <button onClick={()=>save({status:'in_progress'})} style={{padding:'6px 12px',borderRadius:7,border:'none',background:C.warning,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>🔄 {t('req_start_work')}</button>;
          }
          if (task.status==='in_progress' && !isAdmin && (isAssignee || isLeader)) {
            return <button onClick={markDone} style={{padding:'6px 12px',borderRadius:7,border:'none',background:C.success,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>✅ {t('req_mark_done')}</button>;
          }
          return <button onClick={()=>save({})} disabled={saving} style={{padding:'6px 12px',borderRadius:7,border:'none',background:saving?'var(--wt-text-4)':C.primary,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>💾 {t('save')}</button>;
        })()}
        {canDelete&&<button onClick={deleteTask} disabled={saving} title={t('req_delete_btn','Xóa CV')}
          style={{padding:'6px 10px',borderRadius:7,border:'1.5px solid var(--wt-tint-danger-bd)',background:'var(--wt-tint-danger)',color:C.danger,fontSize:12,fontWeight:700,cursor:'pointer',whiteSpace:'nowrap'}}>🗑 <span className="req-del-label">{t('req_delete_btn','Xóa CV')}</span></button>}
        <button onClick={onClose} style={{width:28,height:28,borderRadius:7,border:`1px solid ${C.border}`,background:'var(--wt-surface)',cursor:'pointer',fontSize:16,color:'var(--wt-text-4)',display:'flex',alignItems:'center',justifyContent:'center'}}>×</button>
      </div>

      {/* Status bar */}
      <div className="req-steps-bar" style={{padding:'9px 18px',background:C.bg,borderBottom:`1.5px solid ${C.border}`,display:'flex',alignItems:'center',gap:4,flexShrink:0,flexWrap:'wrap'}}>
        {(isAdmin||isCreator||isLeader ? flowSteps : [
          {key:'in_progress', tkey:'in_progress'},
          {key:'done',        tkey:'done'},
        ]).map((s,i,arr)=>{
          const steps = isAdmin||isCreator||isLeader ? flowSteps : arr;
          const idx   = steps.findIndex(x=>x.key===task.status);
          const effectiveIdx = task.status==='scoring'||task.status==='reviewing' ? (isAdmin||isCreator||isLeader?idx:1) : idx;
          const done  = i < effectiveIdx;
          const active= i === effectiveIdx || (i===1&&['scoring','reviewing','done'].includes(task.status)&&!(isAdmin||isCreator||isLeader));
          const isDone= task.status==='done';
          return (
            <div key={s.key} style={{display:'flex',alignItems:'center',gap:4}}>
              <div style={{display:'flex',alignItems:'center',gap:5,fontSize:11,fontWeight:600,color:done||isDone?C.success:active?C.primary:'var(--wt-text-4)'}}>
                <div style={{width:7,height:7,borderRadius:'50%',background:done||isDone?C.success:active?C.primary:'var(--wt-disabled)'}}/>
                {t(s.tkey)}
              </div>
              {i<arr.length-1&&<div style={{width:20,height:2,background:done||isDone?C.success:'var(--wt-line)',borderRadius:2,margin:'0 3px'}}/>}
            </div>
          );
        })}
      </div>

      {/* Body */}
      <div className="req-detail-body" style={{flex:1,display:'flex',overflow:'hidden'}}>

        <div className="req-form-panel" style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden',borderRight:`1.5px solid ${C.border}`}}>
          <div className="req-form-scroll" style={{flex:1,overflowY:'auto',padding:16}}>

            <Section id="info" icon="📋" title={t('req_job_info')}
              extra={<span style={{fontSize:11,fontWeight:700,padding:'3px 10px',borderRadius:8,background:pr.bg,color:pr.color}}>{pr.icon} {t(pr.key)}</span>}>
              <div style={{display:'flex',flexDirection:'column',gap:12}}>
                <div><label style={FL}>{t('req_title_field')}</label>
                  <input style={{...FI,background:(isCreator||isAdmin)?'var(--wt-surface)':'var(--wt-surface-2)',color:(isCreator||isAdmin)?C.dark:'var(--wt-text-3)'}}
                    defaultValue={task.title}
                    readOnly={!isCreator&&!isAdmin}
                    onBlur={e=>(isCreator||isAdmin)&&e.target.value!==task.title&&save({title:e.target.value})}/>
                </div>
                <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
                  <div style={{flex:'1 1 160px'}}><label style={FL}>{t('req_creator_label')}</label>
                    <input style={{...FI,background:'var(--wt-surface-2)',color:'var(--wt-text-3)'}} value={task.creator_name||'—'} readOnly/>
                  </div>
                  <div style={{flex:'1 1 120px'}}><label style={FL}>{t('req_score_leader_label')}</label>
                    <input style={{...FI,background:'var(--wt-surface-2)',color:task.score!=null?C.success:'var(--wt-text-4)'}} value={task.score!=null?`${+task.score}đ${(task.assignees||[]).some(a=>a.score!=null)&&(task.assignees||[]).length>1?` (${t('req_avg_short','TB')})`:''}`:t('req_not_scored')} readOnly/>
                  </div>
                </div>
                <div><label style={FL}>{t('req_description_label')}</label>
                  <textarea style={{...FI,minHeight:72,resize:'vertical',background:(isCreator||isAdmin)?'var(--wt-surface)':'var(--wt-surface-2)',color:(isCreator||isAdmin)?C.dark:'var(--wt-text-3)'}}
                    defaultValue={task.description||''}
                    readOnly={!isCreator&&!isAdmin}
                    onBlur={e=>(isCreator||isAdmin)&&e.target.value!==(task.description||'')&&save({description:e.target.value})}/>
                </div>
                <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
                  <div style={{flex:'1 1 160px'}}><label style={FL}>{t('priority')}</label>
                    <select style={{...FI,background:(isCreator||isAdmin)?'var(--wt-surface)':'var(--wt-surface-2)'}}
                      value={task.priority||'medium'}
                      disabled={!isCreator&&!isAdmin}
                      onChange={e=>(isCreator||isAdmin)&&save({priority:e.target.value})}>
                      <option value="high">🔴 {t('req_priority_high')}</option><option value="medium">🟡 {t('req_priority_medium')}</option><option value="low">🟢 {t('req_priority_low')}</option>
                    </select>
                  </div>
                  <div style={{flex:'1 1 160px'}}><label style={FL}>{t('status')}</label>
                    {isSuper ? (
                      <select style={FI} value={task.status==='assigned'?'pending':task.status} disabled={saving} onChange={e=>changeStatus(e.target.value)}>
                        {['pending','in_progress','scoring','reviewing','done','cancelled'].map(k=>(
                          <option key={k} value={k}>{STATUS[k].icon} {t(STATUS[k].key)}</option>
                        ))}
                        {task.status==='archived'&&<option value="archived" disabled>🗄 archived</option>}
                      </select>
                    ) : (
                      <div style={{...FI,display:'flex',alignItems:'center',background:'var(--wt-surface-2)'}}>
                        <span style={{fontSize:11,fontWeight:700,padding:'3px 10px',borderRadius:8,background:st.bg,color:st.color}}>{st.icon} {t(st.key)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </Section>

            <Section id="time" icon="⏱" title={t('req_time_section')}>
              <div style={{display:'grid',gridTemplateColumns:'repeat(2, minmax(0,1fr))',gap:12,marginBottom:12}}>
                <div style={{background:C.bg,borderRadius:8,padding:'9px 12px',border:`1px solid ${C.border}`}}>
                  <div style={{fontSize:10,fontWeight:700,color:'var(--wt-text-4)',textTransform:'uppercase',marginBottom:4}}>{t('req_time_received')}</div>
                  <div style={{fontSize:13,fontWeight:600,color:C.dark}}>{fmtDt(task.created_at)}</div>
                </div>
                <div style={{background:task.started_at?'var(--wt-tint-success)':C.bg,borderRadius:8,padding:'9px 12px',border:`1px solid ${task.started_at?'var(--wt-tint-success-bd)':C.border}`}}>
                  <div style={{fontSize:10,fontWeight:700,color:'var(--wt-text-4)',textTransform:'uppercase',marginBottom:4}}>{t('req_time_started')}</div>
                  {task.started_at
                    ? <div style={{fontSize:13,fontWeight:600,color:C.success}}>{fmtDt(task.started_at)}</div>
                    : <div style={{display:'flex',alignItems:'center',gap:8}}>
                        <span style={{fontSize:12,color:'var(--wt-text-4)'}}>{t('req_not_started')}</span>
                        {(isAssignee||isAdmin)&&task.status!=='done'&&(
                          <button onClick={()=>save({status:'in_progress'})} disabled={saving}
                            style={{opacity:saving?.6:1,padding:'3px 10px',borderRadius:6,border:'none',background:C.warning,color:'#fff',fontSize:11,fontWeight:600,cursor:'pointer'}}>
                            🔄 {t('req_start_btn')}
                          </button>
                        )}
                      </div>
                  }
                </div>
                <div style={{background:overdue?'var(--wt-tint-danger)':C.bg,borderRadius:8,padding:'9px 12px',border:`1px solid ${overdue?'var(--wt-tint-danger-bd)':C.border}`}}>
                  <div style={{fontSize:10,fontWeight:700,color:'var(--wt-text-4)',textTransform:'uppercase',marginBottom:4}}>{t('req_time_expected')}</div>
                  <div style={{fontSize:13,fontWeight:600,color:overdue?C.danger:C.dark}}>{fmtDt(task.deadline)}</div>
                  {task.deadline&&<div style={{marginTop:4}}><Countdown deadline={task.deadline} status={task.status} completedAt={task.completed_at}/></div>}
                </div>
                <div style={{background:task.completed_at?'var(--wt-tint-success)':C.bg,borderRadius:8,padding:'9px 12px',border:`1px solid ${task.completed_at?'var(--wt-tint-success-bd)':C.border}`}}>
                  <div style={{fontSize:10,fontWeight:700,color:'var(--wt-text-4)',textTransform:'uppercase',marginBottom:4}}>{t('req_time_completed')}</div>
                  <div style={{fontSize:13,fontWeight:600,color:task.completed_at?C.success:'var(--wt-text-4)'}}>
                    {task.completed_at?fmtDt(task.completed_at):t('req_not_completed')}
                  </div>
                </div>
              </div>
              <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
                <div style={{flex:'1 1 200px'}}><label style={FL}>
                    {t('req_deadline_change')}
                    {!isCreator&&!isAdmin&&<span style={{color:'var(--wt-text-4)',fontSize:10,marginLeft:6}}>🔒 {t('req_lock_creator_admin')}</span>}
                  </label>
                  <input type="datetime-local"
                    style={{...FI,background:(!isCreator&&!isAdmin)?'var(--wt-surface-2)':'var(--wt-surface)',color:(!isCreator&&!isAdmin)?'var(--wt-text-4)':'var(--wt-ink)'}}
                    defaultValue={toLocalInput(task.deadline)}
                    disabled={!isCreator&&!isAdmin}
                    onBlur={e=>(isCreator||isAdmin)&&e.target.value!==toLocalInput(task.deadline)&&save({deadline:e.target.value})}/>
                </div>
                <div style={{flex:'1 1 160px'}}><label style={FL}>{t('req_hours_log')}</label>
                  <div style={{...FI,background:'var(--wt-surface-2)',display:'flex',alignItems:'center'}}>
                    <WorkDuration startedAt={task.started_at} completedAt={task.completed_at} status={task.status}/>
                  </div>
                </div>
              </div>
            </Section>

            <Section id="assignees" icon="👥" title={t('req_assignees_section')} extra={<span style={{fontSize:11,color:'var(--wt-text-4)'}}>{t('req_max_assignees')}</span>}>
              <div style={{display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'}}>
                {(task.assignees||[]).map(a=>(
                  <div key={a.user_id} style={{display:'flex',alignItems:'center',gap:6,padding:'5px 10px',borderRadius:20,background:'var(--wt-tint-primary)',border:'1.5px solid var(--wt-tint-primary-bd)',fontSize:12,color:C.primary,fontWeight:600}}>
                    <Chip color={a.avatar_color||C.primary} name={a.full_name} size={20} uid={a.user_id}/>
                    {a.full_name}
                    {canManageAssignees&&canPickRole
                      ? <RolePicker size="sm" value={a.role} onChange={r=>r!==a.role&&toggleAssigneeRole(a)}/>
                      : <RoleBadge role={a.role}/>}
                    {!!a.added_late && <span title={t('req_late_added_tip', 'Người này được thêm vào SAU KHI công việc đã nộp')} style={{display:'inline-flex',alignItems:'center',gap:3,padding:'1px 7px',borderRadius:20,background:'var(--wt-tint-danger)',border:'1px solid var(--wt-tint-danger-bd)',color:C.danger,fontSize:10,fontWeight:800,whiteSpace:'nowrap'}}>⚠️ {t('req_late_added', 'Thêm sau khi nộp')}</span>}
                    {canManageAssignees&&<span onClick={()=>removeAssignee(a.user_id)} style={{cursor:'pointer',color:'var(--wt-text-4)',fontSize:15,lineHeight:1}} onMouseEnter={e=>e.target.style.color=C.danger} onMouseLeave={e=>e.target.style.color='var(--wt-text-4)'}>×</span>}
                  </div>
                ))}
                {task.status==='pending' && (task.assignees||[]).length===0 && !isLeader && !isAdmin && (
                  <div onClick={claimTask} style={{display:'flex',alignItems:'center',gap:5,padding:'5px 10px',borderRadius:20,border:`1.5px dashed ${C.primary}`,color:C.primary,fontSize:12,fontWeight:600,cursor:'pointer'}}>
                    🙋 {t('req_claim_task')}
                  </div>
                )}
                {canManageAssignees&&(task.assignees||[]).length<12&&(
                  <div onClick={()=>{
                      setPendingRole(mainLocked ? 'support' : 'main');
                      setShowAddUser(p=>!p);
                    }} style={{display:'flex',alignItems:'center',gap:5,padding:'5px 10px',borderRadius:20,border:'1.5px dashed var(--wt-line-strong)',color:'var(--wt-text-3)',fontSize:12,cursor:'pointer'}}
                    onMouseEnter={e=>{e.currentTarget.style.borderColor=C.primary;e.currentTarget.style.color=C.primary;}}
                    onMouseLeave={e=>{e.currentTarget.style.borderColor='var(--wt-line-strong)';e.currentTarget.style.color='var(--wt-text-3)';}}>
                    ＋ {t('req_add_person')}
                  </div>
                )}
              </div>
              {showAddUser&&(
                <div style={{marginTop:8,background:'var(--wt-surface)',border:`1.5px solid ${C.border}`,borderRadius:8,overflow:'hidden'}}>
                  {canPickRole ? <div style={{display:'flex',gap:6,padding:'8px 10px',borderBottom:`1px solid ${C.border}`,background:C.bg}}>
                    <span style={{fontSize:11,color:'var(--wt-text-3)',fontWeight:600,alignSelf:'center'}}>{t('req_role_label')}:</span>
                    <button onClick={()=>!mainLocked&&setPendingRole('main')} disabled={mainLocked}
                      title={mainLocked?t('req_main_taken',{name:mainPerson.full_name,defaultValue:`Đã có người làm chính (${mainPerson.full_name}) — bấm vào nhãn vai trò của người khác để đổi`}):''}
                      style={{padding:'3px 10px',borderRadius:12,border:`1.5px solid ${pendingRole==='main'?C.primary:C.border}`,background:pendingRole==='main'?C.primary:'var(--wt-surface)',color:pendingRole==='main'?'#fff':'var(--wt-text-3)',fontSize:11,fontWeight:600,cursor:mainLocked?'not-allowed':'pointer',opacity:mainLocked?.45:1}}>
                      ⭐ {t('req_role_main')}
                    </button>
                    {mainLocked&&<span style={{fontSize:10.5,color:'var(--wt-text-4)',alignSelf:'center'}}>({t('req_main_is',{name:mainPerson.full_name,defaultValue:`chính: ${mainPerson.full_name}`})})</span>}
                    <button onClick={()=>setPendingRole('support')}
                      style={{padding:'3px 10px',borderRadius:12,border:`1.5px solid ${pendingRole==='support'?C.warning:C.border}`,background:pendingRole==='support'?C.warning:'var(--wt-surface)',color:pendingRole==='support'?'#fff':'var(--wt-text-3)',fontSize:11,fontWeight:600,cursor:'pointer'}}>
                      🤝 {t('req_role_support')}
                    </button>
                  </div> : <div style={{padding:'7px 10px',borderBottom:`1px solid ${C.border}`,background:C.bg,fontSize:11,color:'var(--wt-text-4)'}}>
                    {hasMain ? `🤝 ${t('req_auto_support','Người thêm vào sẽ làm Hỗ trợ')}` : `⭐ ${t('req_auto_main','Người thêm vào sẽ làm Chính')}`}
                  </div>}
                  <div style={{maxHeight:160,overflowY:'auto'}}>
                    {users.filter(u=>u.role!=='admin'&&!existingIds.has(u.id)).map(u=>(
                      <div key={u.id} onClick={()=>addAssignee(u.id,canPickRole?pendingRole:(hasMain?'support':'main'))}
                        style={{display:'flex',alignItems:'center',gap:8,padding:'7px 12px',cursor:'pointer',fontSize:12}}
                        onMouseEnter={e=>e.currentTarget.style.background='var(--wt-tint-primary)'}
                        onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                        <Chip color={u.avatar_color||C.primary} name={u.full_name} size={22}/>
                        <span style={{flex:1,color:C.dark,fontWeight:500}}>{u.full_name}</span>
                        <span style={{color:'var(--wt-text-4)',fontSize:11}}>{u.role}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Section>

            {/* 🕒 Tiến trình — ai tạo, ai nhận, đổi người thì ai nhận tiếp theo,
                chấm điểm, duyệt hoàn thành. Không giới hạn quyền — ai xem được
                CV này thì xem được tiến trình của nó. Bỏ tiêu đề Section theo
                yêu cầu — chỉ còn khối nội dung, không có thanh header. */}
            <div style={{background:'var(--wt-surface)',borderRadius:10,border:`1.5px solid ${C.border}`,padding:'12px 14px',marginBottom:14}}>
              <ActivityTimeline key={activityTick} taskId={task.id} />
            </div>

            <Section id="files" icon="📎" title={t('req_files_section')}>
              <FileSection taskId={task.id} files={task.files||[]} links={task.links||[]} onReload={loadTask}/>
            </Section>

            {isLeader&&(
              <Section id="scoring" icon="🏆" title={t('req_leader_scoring')}>
                {task.status==='scoring'&&(
                  <AssigneeScoring key={`s-${task.id}-${peopleKey}`} task={task}
                    hint={hasPeople
                      ? t('req_leader_score_prompt_each', { defaultValue: 'Chấm điểm sơ bộ cho TỪNG người trong công việc trước khi gửi Manager duyệt lần cuối.' })
                      : t('req_leader_score_prompt', { defaultValue: 'Nhập điểm chấm sơ bộ trước khi gửi lên Manager duyệt lần cuối.' })}
                    {...(reqFlow.final === 'off' ? { hint: t('req_score_finish_hint', 'Quy trình không có bước Manager duyệt — chấm xong là CV Hoàn thành và được tính điểm.') } : null)}
                    actions={collect=>(<>
                      <button onClick={()=>save({status:'in_progress',completed_at:null})}
                        style={{padding:'7px 14px',borderRadius:8,border:`1.5px solid ${C.border}`,background:'var(--wt-surface)',color:'var(--wt-text-3)',fontSize:12,fontWeight:600,cursor:'pointer'}}>↩️ {t('req_send_back')}</button>
                      <button disabled={saving} onClick={()=>{const p=collect(); if(p) save({status:'reviewing',...p});}}
                        style={{padding:'7px 14px',borderRadius:8,border:'none',background:reqFlow.final === 'off' ? C.success : C.primary,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>✅ {reqFlow.final === 'off' ? t('req_score_finish', 'Chấm xong — Hoàn thành CV') : t('req_scoring_done')}</button>
                    </>)}/>
                )}

                {task.status==='reviewing'&&(
                  isAdmin ? (
                    <AssigneeScoring key={`r-${task.id}-${peopleKey}`} task={task} tone={C.success} bg="var(--wt-tint-success)" border="var(--wt-tint-success-bd)"
                      hint={<><b style={{color:C.primary}}>{t('req_ready_for_final_approval')}</b> — {hasPeople
                        ? t('req_rescore_each_hint', { defaultValue: 'kiểm tra / chỉnh điểm từng người rồi duyệt hoàn thành.' })
                        : t('req_rescore_hint')}</>}
                      actions={collect=>(<>
                        <button disabled={saving} onClick={()=>save({status:'in_progress',completed_at:null})}
                          style={{padding:'7px 14px',borderRadius:8,border:`1.5px solid ${C.border}`,background:'var(--wt-surface)',color:'var(--wt-text-3)',fontSize:12,fontWeight:600,cursor:'pointer'}}>↩️ {t('req_send_back')}</button>
                        <button disabled={saving} onClick={()=>{const p=collect(); if(p) save({status:'done',...p});}}
                          style={{padding:'7px 14px',borderRadius:8,border:'none',background:C.success,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>✅ {t('req_approve_done')}</button>
                      </>)}/>
                  ) : (
                    <div style={{display:'flex',alignItems:'center',gap:10,background:'var(--wt-tint-warning)',padding:'14px 16px',borderRadius:10,border:'1.5px solid var(--wt-tint-warning-bd)'}}>
                      <span style={{fontSize:20}}>⏳</span>
                      <div>
                        <div style={{fontSize:12,fontWeight:700,color:C.warning}}>
                          {t('req_waiting_manager_approval', { defaultValue: 'Đã chấm điểm sơ bộ — đang chờ Manager duyệt lần cuối' })}
                        </div>
                        <div style={{fontSize:11,color:'var(--wt-warn-text)',marginTop:2}}>
                          {t('req_waiting_manager_approval_hint', { defaultValue: 'CV sẽ chuyển sang "Hoàn thành" sau khi Manager chấm điểm và duyệt.' })}
                        </div>
                        {personScores}
                      </div>
                    </div>
                  )
                )}

                {['done','archived'].includes(task.status)&&(isSuper ? (
                  <AssigneeScoring key={`d-${task.id}-${peopleKey}`} task={task} tone={C.success} bg="var(--wt-tint-success)" border="var(--wt-tint-success-bd)"
                    hint={<><b style={{color:C.success}}>✅ {t('req_status_done')}</b> — {t('req_admin_rescore_hint','Admin có thể sửa lại điểm đã duyệt.')}</>}
                    actions={collect=>(
                      <button disabled={saving} onClick={()=>{const p=collect(); if(p) save(p);}}
                        style={{padding:'7px 14px',borderRadius:8,border:'none',background:C.success,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>💾 {t('req_update_score','Cập nhật điểm')}</button>
                    )}/>
                ) : (
                  <div>
                    <div style={{fontSize:12,color:C.success,fontWeight:600,marginBottom:8}}>✅ {t('req_status_done')}</div>
                    {personScores}
                  </div>
                ))}
                {!['scoring','reviewing','done','archived'].includes(task.status)&&(
                  <div style={{fontSize:12,color:'var(--wt-text-4)'}}>{t('req_waiting_completion')}</div>
                )}
              </Section>
            )}

          </div>

          <div className="req-form-footer" style={{padding:'10px 16px',borderTop:`1.5px solid ${C.border}`,display:'flex',gap:8,alignItems:'center',background:'var(--wt-surface)',flexShrink:0}}>
            <div style={{flex:1,minWidth:0,fontSize:12,color:'var(--wt-text-4)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{t('req_created_by',{time:fmtDt(task.created_at),name:task.creator_name})}</div>
            {task.can_recall&&(
              <button onClick={recall} disabled={saving} title={t('req_recall_hint')}
                style={{padding:'6px 12px',borderRadius:7,border:`1.5px solid ${C.warning}`,background:'var(--wt-surface)',color:C.warning,fontSize:12,fontWeight:700,cursor:saving?'default':'pointer',whiteSpace:'nowrap'}}>
                ↩️ {t('req_recall')}
              </button>
            )}
            {/* Chỉ cho nộp hoàn thành khi đã bấm Bắt đầu — chưa bắt đầu thì chỉ có nút Lưu */}
            {(task.status==='in_progress'||(task.status==='assigned'&&task.started_at)) ? (
              <button onClick={markDone} disabled={saving} style={{padding:'6px 14px',borderRadius:7,border:'none',opacity:saving?.6:1,background:C.warning,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>✅ {t('req_submit_done')}</button>
            ) : (
              <button onClick={()=>save({})} disabled={saving} style={{padding:'6px 14px',borderRadius:7,border:'none',background:saving?'var(--wt-text-4)':C.success,color:'#fff',fontSize:12,fontWeight:600,cursor:'pointer'}}>💾 {t('save')}</button>
            )}
          </div>
        </div>

        <div className="req-chat-panel" style={{width:300,flexShrink:0,display:'flex',flexDirection:'column',overflow:'hidden',background:'var(--wt-surface-2)'}}>
          <div style={{padding:'11px',textAlign:'center',fontSize:12,fontWeight:600,color:C.primary,borderBottom:`2.5px solid ${C.primary}`,flexShrink:0}}>💬 {t('req_messages_tab')}</div>

          <div ref={feedRef} style={{flex:1,overflowY:'auto',overflowX:'hidden',padding:12,display:'flex',flexDirection:'column',gap:10}}>
            {chatItems.length===0&&<div style={{textAlign:'center',padding:20,color:'var(--wt-text-4)',fontSize:12}}>{t('req_no_messages')}</div>}
            {chatItems.map((c,i)=>{
              const isMe=c.user_id===user?.id;
              return (
                <div key={i} style={{display:'flex',gap:8,flexDirection:isMe?'row-reverse':'row'}}>
                  <Chip color={c.avatar_color||C.primary} name={c.full_name||'?'} size={26} uid={c.user_id}/>
                  <div style={{maxWidth:'80%',minWidth:0}}>
                    <div style={{display:'flex',alignItems:'center',gap:6,marginBottom:3,flexDirection:isMe?'row-reverse':'row'}}>
                      <span style={{fontSize:11,fontWeight:700,color:isMe?C.primary:C.dark}}>{c.full_name}</span>
                      <span style={{fontSize:10,color:'var(--wt-text-4)'}}>{fmtDt(c.created_at)}</span>
                    </div>
                    <div style={{background:isMe?'var(--wt-tint-primary)':'var(--wt-surface)',border:`1px solid ${isMe?'var(--wt-tint-primary-bd)':C.border}`,borderRadius:isMe?'12px 4px 12px 12px':'4px 12px 12px 12px',padding:'8px 12px',fontSize:12,color:'var(--wt-ink)',lineHeight:1.5}}>
                      {(c.content||c.message)&&<div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',wordBreak:'break-word'}}><Linkify text={c.content||c.message}/></div>}
                      {(c.file_name||c.filename)&&(
                        <a href={resolveFileUrl(c.file_url||c.url)} target="_blank" rel="noreferrer"
                          style={{display:'flex',alignItems:'center',gap:6,marginTop:(c.content||c.message)?6:0,padding:'6px 9px',borderRadius:8,background:'var(--wt-surface)',border:`1px solid ${C.border}`,textDecoration:'none',color:C.primary,fontSize:11,fontWeight:600}}>
                          <span>{chatFileIcon(c.file_name||c.filename)}</span>
                          <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0}}>{c.file_name||c.filename}</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {typerNames.length>0&&(
            <div aria-live="polite" style={{padding:'5px 12px',fontSize:11,color:'var(--wt-text-3)',display:'flex',alignItems:'center',gap:6,flexShrink:0,minWidth:0}}>
              <span className="req-typing-dots"><i/><i/><i/></span>
              <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0}}>
                {typerNames.length===1 ? t('req_typing_one',{name:typerNames[0]})
                  : typerNames.length===2 ? t('req_typing_two',{a:typerNames[0],b:typerNames[1]})
                  : t('req_typing_many',{name:typerNames[0],count:typerNames.length-1})}
              </span>
            </div>
          )}
          <div style={{padding:'10px 12px',borderTop:`1.5px solid ${C.border}`,flexShrink:0}}>
            {attachFile&&(
              <div style={{display:'flex',alignItems:'center',gap:6,marginBottom:6,padding:'5px 9px',borderRadius:8,background:'var(--wt-tint-primary)',border:'1px solid var(--wt-tint-primary-bd)',fontSize:11,color:C.primary,fontWeight:600}}>
                <span>{chatFileIcon(attachFile.name)}</span>
                <span style={{flex:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{attachFile.name}</span>
                <span onClick={()=>setAttachFile(null)} style={{cursor:'pointer',color:'var(--wt-text-4)',fontSize:14}}>×</span>
              </div>
            )}
            <textarea value={comment} onChange={e=>{setComment(e.target.value); typingInput(e.target.value);}}
              placeholder={t('req_message_placeholder')}
              onKeyDown={e=>{
                if (e.key!=='Enter' || e.nativeEvent.isComposing) return; // đang gõ dấu (IME) thì bỏ qua
                if (e.shiftKey) return; // Shift+Enter: trình duyệt tự xuống dòng
                e.preventDefault();
                if (e.altKey || e.ctrlKey || e.metaKey) {
                  // Alt+Enter: xuống dòng tại vị trí con trỏ (textarea không tự làm với Alt)
                  const el=e.currentTarget, a=el.selectionStart, b=el.selectionEnd;
                  setComment(v=>v.slice(0,a)+'\n'+v.slice(b));
                  requestAnimationFrame(()=>{ el.selectionStart=el.selectionEnd=a+1; });
                  return;
                }
                sendComment(); // Enter: gửi
              }}
              style={{width:'100%',padding:'8px 10px',border:`1.5px solid ${C.border}`,borderRadius:8,fontSize:12,resize:'none',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}
              rows={3}/>
            <input ref={chatFileRef} type="file" style={{display:'none'}} onChange={pickChatFile}
              accept=".jpg,.jpeg,.png,.gif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.txt,.csv,.mp4,.mov"/>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:6,marginTop:6}}>
              <button onClick={()=>chatFileRef.current.click()} title={t('req_attach_file')}
                style={{width:28,height:28,borderRadius:7,border:`1.5px solid ${C.border}`,background:'var(--wt-surface)',color:'var(--wt-text-3)',cursor:'pointer',fontSize:14,display:'flex',alignItems:'center',justifyContent:'center'}}>📎</button>
              <button onClick={sendComment} disabled={sendingMsg||(!comment.trim()&&!attachFile)}
                style={{padding:'5px 14px',borderRadius:7,border:'none',background:(comment.trim()||attachFile)&&!sendingMsg?C.primary:'var(--wt-disabled)',color:'#fff',fontSize:11,fontWeight:600,cursor:'pointer'}}>
                {sendingMsg?'…':`➤ ${t('send')}`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Create Panel ──
function CreatePanel({groups,users,canScore=true,ownGroupOnly=false,onClose,onSaved}){
  const { t } = useTranslation();
  // Trợ lý Leader (ownGroupOnly): bắt buộc nhóm của mình · canScore: hiện ô "Điểm dự kiến" (🔐 Phân quyền)
  const [form,setForm]=useState({title:'',description:'',priority:'medium',deadline:'',group_id:ownGroupOnly?(groups[0]?.id||''):'',assignees:[],score:''});
  const [saving,setSaving]=useState(false);
  const s=(k,v)=>setForm(p=>({...p,[k]:v}));
  const [pickQ,setPickQ]=useState('');
  const canPickRole = useAuth(s => s.user?.role==='admin' || !!s.user?.features?.assign_roles);
  const multiMain = useAuth(s => !!s.user?.features?.multi_main);
  const maxScore = useAuth(s => s.user?.features?.max_score) || 10;
  const [addAs,setAddAs]=useState('main'); // thêm người tiếp theo với vai trò nào
  const hasMainF = form.assignees.some(a=>a.role==='main');
  const pickList = users.filter(u=>u.role!=='admin' && !form.assignees.some(a=>a.user_id===u.id)
    && (!pickQ.trim() || (u.full_name||'').toLowerCase().includes(pickQ.trim().toLowerCase())));
  const addPerson = (u)=>{
    // chưa có ai chính → người này làm chính; chọn "Chính" khi đã có người chính → người mới làm chính, người cũ sang hỗ trợ
    const role = !hasMainF ? 'main' : (canPickRole && addAs==='main' ? 'main' : 'support');
    // chỉ 1 người chính → người chính cũ sang hỗ trợ; nhiều người chính → giữ nguyên
    const rest = role==='main' && !multiMain ? form.assignees.map(a=>({...a, role:'support'})) : form.assignees;
    s('assignees',[...rest,{user_id:u.id,role,full_name:u.full_name,avatar_color:u.avatar_color}]);
    setPickQ(''); setAddAs('support');
  };
  const setFormRole = (uid, role)=>{
    const target = form.assignees.find(a=>a.user_id===uid);
    if (!target || target.role===role) return;
    if (role==='support' && form.assignees.length===1)
      return toast({ kind:'warning', title:t('req_need_one_main_title','Cần ít nhất 1 người làm Chính'), note:t('req_alone_main', ALONE_MSG) });
    if (!multiMain) return toggleFormAssigneeRole(uid);
    // hạ người chính cuối cùng → người kế tiếp tự lên làm chính
    const next = role==='support' && mainCountF<=1 ? form.assignees.find(a=>a.user_id!==uid) : null;
    s('assignees', form.assignees.map(a=>a.user_id===uid ? {...a, role} : next && a.user_id===next.user_id ? {...a, role:'main'} : a));
  };
  const mainCountF = form.assignees.filter(a=>a.role==='main').length;
  const removePerson = (uid)=>{
    const left = form.assignees.filter(x=>x.user_id!==uid);
    // bỏ người chính → người đầu tiên còn lại lên làm chính
    if (left.length && !left.some(a=>a.role==='main')) left[0] = {...left[0], role:'main'};
    s('assignees', left);
    if (!left.length) setAddAs('main');
  };

  // Mỗi CV chỉ 1 người làm CHÍNH
  const toggleFormAssigneeRole = (uid)=>{
    const target = form.assignees.find(a=>a.user_id===uid);
    if (!target) return;
    if (target.role==='support') {
      s('assignees', form.assignees.map(a=>({...a, role: a.user_id===uid ? 'main' : 'support'})));
    } else if (form.assignees.length>1) {
      // Hạ người chính → người kế tiếp lên làm chính
      const next = form.assignees.find(a=>a.user_id!==uid);
      s('assignees', form.assignees.map(a=>({...a, role: a.user_id===next.user_id ? 'main' : 'support'})));
    }
  };

  const submit=async()=>{
    if(!form.title.trim()) return notify(t('req_title_required_alert'));
    setSaving(true);
    try{
      const payload = { ...form, score: form.score===''?undefined:+form.score };
      const{data}=await api.post('/requests',payload);
      onSaved(data.data?.id);
    }
    catch(e){notify(e);}
    finally{setSaving(false);}
  };

  return (
    <div style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}}>
      <div style={{padding:'10px 18px',borderBottom:`1px solid ${C.border}`,display:'flex',alignItems:'center',gap:8,background:'var(--wt-surface)',flexShrink:0}}>
        <div style={{flex:1,fontSize:14,fontWeight:800,color:C.dark}}>➕ {t('req_create_title')}</div>
        <button onClick={onClose} style={{width:28,height:28,borderRadius:7,border:`1px solid ${C.border}`,background:'var(--wt-surface)',cursor:'pointer',fontSize:16,color:'var(--wt-text-4)',display:'flex',alignItems:'center',justifyContent:'center'}}>×</button>
      </div>
      <div style={{flex:1,overflowY:'auto',padding:16}}>
        <Section icon="📋" title={t('req_info_section')}>
          <div style={{display:'flex',flexDirection:'column',gap:12}}>
            <div><label style={FL}>{t('req_title_required')}</label><input style={FI} value={form.title} onChange={e=>s('title',e.target.value)} autoFocus placeholder={t('req_title_placeholder')}/></div>
            <div><label style={FL}>{t('req_description_label')}</label><textarea style={{...FI,minHeight:72,resize:'vertical'}} value={form.description} onChange={e=>s('description',e.target.value)}/></div>
            <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
              <div style={{flex:'1 1 140px'}}><label style={FL}>{t('priority')}</label>
                <select style={FI} value={form.priority} onChange={e=>s('priority',e.target.value)}>
                  <option value="high">🔴 {t('req_priority_high')}</option><option value="medium">🟡 {t('req_priority_medium')}</option><option value="low">🟢 {t('req_priority_low')}</option>
                </select>
              </div>
              <div style={{flex:'1 1 140px'}}><label style={FL}>{t('group')}</label>
                <select style={FI} value={form.group_id} onChange={e=>s('group_id',e.target.value)}>
                  {!ownGroupOnly&&<option value="">{t('req_no_group')}</option>}
                  {groups.map(g=><option key={g.id} value={g.id}>{g.icon} {g.name}</option>)}
                </select>
              </div>
              {canScore&&<div style={{flex:'1 1 100px'}}><label style={FL}>{t('req_score_rating')}</label>
                <input type="number" min="0" max={maxScore} step="0.5" style={FI} value={form.score}
                  onChange={e=>s('score',e.target.value)} placeholder="–"/>
              </div>}
            </div>
            <div><label style={FL}>{t('deadline')}</label><input type="datetime-local" style={FI} value={form.deadline} onChange={e=>s('deadline',e.target.value)}/></div>
          </div>
        </Section>
        <Section icon="👥" title={t('req_assign_to')}>
          {form.assignees.length>0&&<div style={{display:'flex',flexDirection:'column',gap:6,marginBottom:8}}>
            {[...form.assignees].sort((x,y)=>(x.role==='main'?0:1)-(y.role==='main'?0:1)).map(a=>(
              <div key={a.user_id} style={{display:'flex',alignItems:'center',gap:8,padding:'6px 8px 6px 10px',borderRadius:10,
                background:a.role==='main'?'var(--wt-tint-primary)':'var(--wt-surface)',border:`1.5px solid ${a.role==='main'?'var(--wt-tint-primary-bd)':C.border}`}}>
                <Chip color={a.avatar_color||C.primary} name={a.full_name} size={22}/>
                <span style={{flex:1,minWidth:0,fontSize:12.5,fontWeight:700,color:C.dark,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{a.full_name}</span>
                {canPickRole
                  ? <RolePicker size="sm" value={a.role} onChange={r=>setFormRole(a.user_id,r)} />
                  : <RoleBadge role={a.role}/>}
                <span onClick={()=>removePerson(a.user_id)} title={t('remove','Bỏ')} style={{cursor:'pointer',color:'var(--wt-text-4)',fontSize:16,lineHeight:1,padding:'0 2px'}}>×</span>
              </div>
            ))}
            <div style={{fontSize:11,color:'var(--wt-text-4)'}}>
              {canPickRole
                ? multiMain
                  ? `💡 ${t('req_role_hint_multi','Chọn được nhiều người làm Chính (chịu trách nhiệm chính), còn lại là Hỗ trợ. Mỗi CV cần ít nhất 1 người Chính.')}`
                  : `💡 ${t('req_role_hint','Mỗi CV có 1 người làm Chính (chịu trách nhiệm chính), còn lại là Hỗ trợ. Chọn người khác làm Chính thì người cũ tự chuyển sang Hỗ trợ.')}`
                : `💡 ${t('req_role_auto_hint','Người được chọn đầu tiên làm Chính, người thêm sau là Hỗ trợ.')}`}
            </div>
          </div>}
          {/* Danh sách tự vẽ thay <select>: popup gốc của trình duyệt có lúc hiện trắng (zoom, dịch trang) */}
          <div style={{border:`1.5px solid ${C.border}`,borderRadius:8,overflow:'hidden',background:'var(--wt-surface)'}}>
            {canPickRole&&hasMainF&&<div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',padding:'7px 10px',borderBottom:`1px solid ${C.border}`,background:C.bg}}>
              <span style={{fontSize:11,color:'var(--wt-text-3)',fontWeight:700}}>{t('req_add_as','Thêm người tiếp theo làm')}:</span>
              <RolePicker size="sm" value={addAs} onChange={setAddAs}/>
            </div>}
            <input style={{...FI,border:'none',borderBottom:`1px solid ${C.border}`,borderRadius:0}} value={pickQ} onChange={e=>setPickQ(e.target.value)} placeholder={`🔍 ${t('req_choose_person')}`}/>
            <div style={{maxHeight:180,overflowY:'auto'}}>
              {pickList.map(u=>(
                <div key={u.id} onClick={()=>addPerson(u)}
                  style={{display:'flex',alignItems:'center',gap:8,padding:'7px 12px',cursor:'pointer',fontSize:12}}
                  onMouseEnter={e=>e.currentTarget.style.background='var(--wt-tint-primary)'}
                  onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                  <Chip color={u.avatar_color||C.primary} name={u.full_name} size={22}/>
                  <span style={{flex:1,color:C.dark,fontWeight:500}}>{u.full_name}</span>
                  <span style={{color:'var(--wt-text-4)',fontSize:11}}>{u.role}</span>
                </div>
              ))}
              {!pickList.length&&<div style={{padding:'10px 12px',fontSize:12,color:'var(--wt-text-4)'}}>—</div>}
            </div>
          </div>
        </Section>
      </div>
      <div style={{padding:'10px 16px',borderTop:`1.5px solid ${C.border}`,display:'flex',gap:8,justifyContent:'flex-end',background:'var(--wt-surface)',flexShrink:0}}>
        <button onClick={onClose} style={{padding:'7px 16px',borderRadius:8,border:`1.5px solid ${C.border}`,background:'var(--wt-surface)',fontSize:13,fontWeight:600,cursor:'pointer',color:'var(--wt-text-2)'}}>{t('cancel')}</button>
        <button onClick={submit} disabled={saving||!form.title.trim()} style={{padding:'7px 16px',borderRadius:8,border:'none',background:saving?'var(--wt-text-4)':C.primary,color:'#fff',fontSize:13,fontWeight:600,cursor:'pointer'}}>
          {saving?'...':`✓ ${t('req_create_confirm')}`}
        </button>
      </div>
    </div>
  );
}

// ── File Section ──
function FileSection({ taskId, files, links = [], onReload }) {
  const { t } = useTranslation();
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef();
  const [linkForm, setLinkForm] = useState(null); // null | { url, title }
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkErr, setLinkErr] = useState('');

  const saveLink = async () => {
    if (!linkForm?.url.trim()) return setLinkErr(t('req_link_err_empty', 'Vui lòng dán link'));
    setLinkBusy(true);
    try {
      await api.post(`/requests/${taskId}/links`, { url: linkForm.url, title: linkForm.title });
      setLinkForm(null); setLinkErr(''); onReload();
    } catch (e) { setLinkErr(e.response?.data?.message || e.message); }
    finally { setLinkBusy(false); }
  };
  const deleteLink = async (id) => {
    if (!(await confirmDialog({ title:t('req_link_delete_confirm'), kind:'danger', confirmLabel:t('delete') }))) return;
    try { await api.delete(`/requests/${taskId}/links/${id}`); onReload(); }
    catch (e) { notify(e); }
  };
  const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };

  const handleUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      await api.post(`/requests/${taskId}/files`, form, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      onReload();
    } catch(err) {
      notify(err);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleDelete = async (fileId) => {
    if (!(await confirmDialog({ title:t('req_delete_file_confirm'), kind:'danger', confirmLabel:t('delete') }))) return;
    try {
      await api.delete(`/requests/${taskId}/files/${fileId}`);
      onReload();
    } catch(e) { notify(e); }
  };

  const getIcon = (name) => {
    const ext = (name||'').split('.').pop().toLowerCase();
    if (['jpg','jpeg','png','gif'].includes(ext)) return '🖼';
    if (['pdf'].includes(ext)) return '📄';
    if (['doc','docx'].includes(ext)) return '📝';
    if (['xls','xlsx'].includes(ext)) return '📊';
    if (['zip','rar'].includes(ext)) return '🗜';
    if (['mp4','mov'].includes(ext)) return '🎬';
    return '📎';
  };

  const BASE = (import.meta.env.VITE_API_URL||'http://localhost:3001/api').replace('/api','');

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
      {files.map(f => (
        <div key={f.id} style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px', background:'var(--wt-surface-2)', borderRadius:8, border:'1px solid var(--wt-line)' }}>
          <span style={{ fontSize:18 }}>{getIcon(f.filename)}</span>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:12, fontWeight:600, color:'var(--wt-ink)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.filename}</div>
            <div style={{ fontSize:10, color:'var(--wt-text-4)' }}>{f.filesize} · {f.uploader_name||'Unknown'}</div>
          </div>
          <a href={f.url||(BASE+'/uploads/'+(f.stored_name||f.filename))}
            target="_blank" rel="noreferrer"
            style={{ fontSize:11, color:'#3654ff', textDecoration:'none', fontWeight:600, padding:'3px 8px', borderRadius:5, border:'1px solid var(--wt-tint-primary-bd)', background:'var(--wt-tint-primary)' }}>
            ⬇ {t('req_download')}
          </a>
          <button onClick={()=>handleDelete(f.id)}
            style={{ width:24, height:24, borderRadius:5, border:'1px solid var(--wt-tint-danger)', background:'var(--wt-tint-danger)', color:'#e5384d', cursor:'pointer', fontSize:12, display:'flex', alignItems:'center', justifyContent:'center' }}>
            ×
          </button>
        </div>
      ))}

      {links.map(l => (
        <div key={`link-${l.id}`} style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px', background:'var(--wt-surface-2)', borderRadius:8, border:'1px solid var(--wt-line)' }}>
          <span style={{ fontSize:18 }}>🔗</span>
          <div style={{ flex:1, minWidth:0 }}>
            <div title={l.url} style={{ fontSize:12, fontWeight:600, color:'var(--wt-ink)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{l.title || l.url}</div>
            <div style={{ fontSize:10, color:'var(--wt-text-4)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{hostOf(l.url)} · {l.added_by_name||'Unknown'}</div>
          </div>
          <a href={l.url} target="_blank" rel="noopener noreferrer"
            style={{ fontSize:11, color:'#3654ff', textDecoration:'none', fontWeight:600, padding:'3px 8px', borderRadius:5, border:'1px solid var(--wt-tint-primary-bd)', background:'var(--wt-tint-primary)', whiteSpace:'nowrap' }}>
            ↗ {t('req_link_open', 'Mở link')}
          </a>
          <button onClick={()=>deleteLink(l.id)} title={t('delete','Xóa')}
            style={{ width:24, height:24, borderRadius:5, border:'1px solid var(--wt-tint-danger)', background:'var(--wt-tint-danger)', color:'#e5384d', cursor:'pointer', fontSize:12, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
            ×
          </button>
        </div>
      ))}

      {linkForm && (
        <div style={{ display:'flex', flexDirection:'column', gap:8, padding:'10px 12px', borderRadius:8, border:'1.5px solid var(--wt-tint-primary-bd)', background:'var(--wt-tint-primary)' }}>
          <input autoFocus value={linkForm.url} onChange={e=>{ setLinkForm(f=>({...f,url:e.target.value})); setLinkErr(''); }} onKeyDown={e=>e.key==='Enter'&&saveLink()}
            placeholder={t('req_link_url_ph', 'Dán link vào đây (https://...)')} maxLength={2000}
            style={{ padding:'8px 10px', borderRadius:7, border:'1.5px solid var(--wt-line)', fontSize:12.5, outline:'none', background:'var(--wt-surface)', color:'var(--wt-ink)' }}/>
          <input value={linkForm.title} onChange={e=>setLinkForm(f=>({...f,title:e.target.value}))} onKeyDown={e=>e.key==='Enter'&&saveLink()}
            placeholder={t('req_link_title_ph', 'Tên hiển thị (không bắt buộc), VD: Bản vẽ line 3')} maxLength={200}
            style={{ padding:'8px 10px', borderRadius:7, border:'1.5px solid var(--wt-line)', fontSize:12.5, outline:'none', background:'var(--wt-surface)', color:'var(--wt-ink)' }}/>
          {linkErr && <div style={{ fontSize:11.5, fontWeight:600, color:'#e5384d' }}>{linkErr}</div>}
          <div style={{ display:'flex', gap:6, justifyContent:'flex-end' }}>
            <button onClick={()=>{ setLinkForm(null); setLinkErr(''); }} disabled={linkBusy}
              style={{ padding:'6px 12px', borderRadius:7, border:'1.5px solid var(--wt-line)', background:'var(--wt-surface)', color:'var(--wt-text-2)', fontSize:12, fontWeight:600, cursor:'pointer' }}>{t('cancel','Hủy')}</button>
            <button onClick={saveLink} disabled={linkBusy}
              style={{ padding:'6px 14px', borderRadius:7, border:'none', background:'#3654ff', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer', opacity:linkBusy?.7:1 }}>{linkBusy ? '...' : `🔗 ${t('req_link_save', 'Lưu link')}`}</button>
          </div>
        </div>
      )}

      <input ref={fileRef} type="file" style={{ display:'none' }} onChange={handleUpload}
        accept=".jpg,.jpeg,.png,.gif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.txt,.csv,.mp4,.mov"/>

      <div onClick={()=>!uploading&&fileRef.current.click()}
        style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8, padding:'10px 14px', borderRadius:8, border:'2px dashed var(--wt-line-strong)', color:uploading?'var(--wt-text-4)':'var(--wt-text-3)', fontSize:12, fontWeight:600, cursor:uploading?'not-allowed':'pointer', background:uploading?'var(--wt-surface-2)':'transparent' }}
        onMouseEnter={e=>{ if(!uploading){e.currentTarget.style.borderColor='#3654ff';e.currentTarget.style.color='#3654ff';e.currentTarget.style.background='var(--wt-tint-primary)';}}}
        onMouseLeave={e=>{ if(!uploading){e.currentTarget.style.borderColor='var(--wt-line-strong)';e.currentTarget.style.color='var(--wt-text-3)';e.currentTarget.style.background='transparent';}}}>
        {uploading ? `⏳ ${t('req_uploading')}` : `📎 ${t('req_attach_file')}`}
      </div>
      {!linkForm && (
        <div onClick={()=>setLinkForm({ url:'', title:'' })}
          style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:8, padding:'10px 14px', borderRadius:8, border:'2px dashed var(--wt-line-strong)', color:'var(--wt-text-3)', fontSize:12, fontWeight:600, cursor:'pointer', transition:'all .15s' }}
          onMouseEnter={e=>{e.currentTarget.style.borderColor='#3654ff';e.currentTarget.style.color='#3654ff';e.currentTarget.style.background='var(--wt-tint-primary)';}}
          onMouseLeave={e=>{e.currentTarget.style.borderColor='var(--wt-line-strong)';e.currentTarget.style.color='var(--wt-text-3)';e.currentTarget.style.background='transparent';}}>
          🔗 {t('req_attach_link', 'Đính kèm link')}
        </div>
      )}
    </div>
  );
}