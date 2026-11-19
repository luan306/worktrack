// Thẻ / dòng bấm được nhưng là LINK THẬT (<a href>): chuột phải có "Mở liên kết trong thẻ mới",
// Ctrl / Cmd + bấm, Shift + bấm, bấm chuột giữa → mở thẻ / cửa sổ mới như mọi link.
// Bấm chuột trái bình thường → gọi onOpen() (mở ngay trong app, không tải lại trang).
//   <LinkCard href={`/requests?id=${task.id}`} onOpen={() => …} className="…" style={{…}}>…</LinkCard>
const plainClick = (e) => e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;

export default function LinkCard({ href, onOpen, style, children, ...rest }) {
  return (
    <a href={href} {...rest}
      onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); onOpen?.(e); }}
      style={{ display: 'block', color: 'inherit', textDecoration: 'none', ...style }}>
      {children}
    </a>
  );
}
