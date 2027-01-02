export function PreviewNote({ children }: { children: string }) {
  return (
    <div className="sim">
      <b>미리보기</b>
      <span>{children} 실제 매장에 반영되지 않아요.</span>
    </div>
  );
}
export function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="no-results">
      <b>{title}</b>
      <small>{detail}</small>
    </div>
  );
}
