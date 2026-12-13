import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import type { ReactElement, ReactNode } from "react";

/** Open modals, innermost last: only the innermost one answers Escape. */
const openModals: symbol[] = [];

interface ModalProps {
  title: string;
  /** Called on a backdrop tap or Escape. Leave out to ignore both. */
  onDismiss?: () => void;
  /** Shown at the right of the header, for example a Close button. */
  headerAction?: ReactNode;
  /** Actions kept in view at the bottom of the modal. */
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  /** "top" stacks above another open modal, for example a picker over the editor. */
  layer?: "base" | "top";
}

/**
 * Dialog shell: a centred card on wide screens and a full-screen sheet on phones, with
 * the header and footer kept in view while the body scrolls. Locks page scrolling while open.
 */
export function Modal({
  title,
  onDismiss,
  headerAction,
  footer,
  children,
  className,
  layer = "base"
}: ModalProps): ReactElement {
  const titleID = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    const token = Symbol("modal");
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openModals.push(token);
    document.body.classList.add("has-modal");
    dialogRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openModals[openModals.length - 1] === token) {
        dismissRef.current?.();
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      openModals.splice(openModals.indexOf(token), 1);
      if (openModals.length === 0) {
        document.body.classList.remove("has-modal");
      }
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);

  // Rendered into <body>, so a modal opened from inside another one is not clipped by it.
  return createPortal(
    <div
      className={layer === "top" ? "modal-backdrop modal-backdrop--top" : "modal-backdrop"}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onDismiss?.();
        }
      }}
    >
      <section
        ref={dialogRef}
        className={className ? `modal ${className}` : "modal"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleID}
        tabIndex={-1}
      >
        <header className="modal__header">
          <h2 id={titleID}>{title}</h2>
          {headerAction}
        </header>
        <div className="modal__body">{children}</div>
        {footer ? <footer className="modal__footer">{footer}</footer> : null}
      </section>
    </div>,
    document.body
  );
}
