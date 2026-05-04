"use client";

import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";

type ToastType = "success" | "error" | "info" | "loading";

type ToastInput = {
  title: string;
  description?: string;
  type?: ToastType;
  actionLabel?: string;
  actionHref?: string;
  durationMs?: number;
};

type Toast = ToastInput & {
  id: string;
  type: ToastType;
};

type ToastContextValue = {
  notify: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
  success: (title: string, options?: Omit<ToastInput, "title" | "type">) => string;
  error: (title: string, options?: Omit<ToastInput, "title" | "type">) => string;
  info: (title: string, options?: Omit<ToastInput, "title" | "type">) => string;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((input: ToastInput) => {
    const id = crypto.randomUUID();
    const toast: Toast = {
      ...input,
      id,
      type: input.type ?? "info"
    };
    setToasts((current) => [toast, ...current].slice(0, 4));
    if (toast.type !== "loading") {
      window.setTimeout(() => dismiss(id), input.durationMs ?? 5200);
    }
    return id;
  }, [dismiss]);

  const value = useMemo<ToastContextValue>(() => ({
    notify,
    dismiss,
    success: (title, options) => notify({ ...options, title, type: "success" }),
    error: (title, options) => notify({ ...options, title, type: "error", durationMs: options?.durationMs ?? 7200 }),
    info: (title, options) => notify({ ...options, title, type: "info" })
  }), [dismiss, notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-region" role="region" aria-label="Notifications">
        {toasts.map((toast) => (
          <article className={`toast toast-${toast.type}`} key={toast.id} role={toast.type === "error" ? "alert" : "status"}>
            <div className="toast-icon" aria-hidden="true">
              {toast.type === "success" && <CheckCircle2 size={18} />}
              {toast.type === "error" && <AlertCircle size={18} />}
              {toast.type === "info" && <Info size={18} />}
              {toast.type === "loading" && <Loader2 className="toast-spin" size={18} />}
            </div>
            <div className="toast-copy">
              <strong>{toast.title}</strong>
              {toast.description && <p>{toast.description}</p>}
              {toast.actionHref && toast.actionLabel && (
                <a className="toast-action" href={toast.actionHref}>{toast.actionLabel}</a>
              )}
            </div>
            <button className="toast-close" type="button" onClick={() => dismiss(toast.id)} aria-label="Dismiss notification">
              <X size={16} />
            </button>
          </article>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}
