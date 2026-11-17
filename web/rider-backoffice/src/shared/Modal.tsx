// 확인 창(daisyUI modal). 네이티브 <dialog> 의 showModal 은 테스트 환경(jsdom)에 없어 열린 상태 클래스로 그린다.
import { useId, type ReactNode } from 'react';

export function Modal({
  title,
  children,
  actions,
  onClose,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly actions: ReactNode;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  return (
    <div
      className="modal modal-open"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="modal-box space-y-3">
        <h3 id={titleId} className="text-lg font-bold">
          {title}
        </h3>
        {children}
        <div className="modal-action">{actions}</div>
      </div>
      <button type="button" className="modal-backdrop" aria-hidden="true" tabIndex={-1} onClick={onClose} />
    </div>
  );
}
