import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import type { ToastItem } from "../hooks/useUncensoredCode";
import { cx } from "./ui";

const TOAST_ICON = {
  error: CircleAlert,
  success: CircleCheck,
  warning: TriangleAlert,
  info: Info,
} as const;

export function Toasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = TOAST_ICON[toast.kind];
        return (
          <div key={toast.id} className={cx("toast", `toast-${toast.kind}`)} role={toast.kind === "error" ? "alert" : "status"}>
            <span className="toast-icon">
              <Icon size={17} aria-hidden="true" />
            </span>
            <div className="toast-body">
              <div className="toast-title">{toast.title}</div>
              {toast.message && <div className="toast-message">{toast.message}</div>}
            </div>
            <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export default Toasts;
