import { AnimatePresence, motion } from "framer-motion";
import { X } from "@phosphor-icons/react";
import { create } from "zustand";
import { cn } from "@/lib/cn";

type ToastTone = "info" | "error" | "success";

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  body?: string;
}

interface ToastState {
  items: ToastItem[];
  push: (toast: Omit<ToastItem, "id">) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToasts = create<ToastState>((set, get) => ({
  items: [],
  push: (toast) => {
    const id = nextId++;
    set({ items: [...get().items, { ...toast, id }].slice(-4) });
    window.setTimeout(() => get().dismiss(id), toast.tone === "error" ? 7000 : 4500);
  },
  dismiss: (id) => set({ items: get().items.filter((t) => t.id !== id) }),
}));

/** Shorthand: `toast.error("Couldn't sign in", "…")`. */
export const toast = {
  info: (title: string, body?: string) => useToasts.getState().push({ tone: "info", title, body }),
  success: (title: string, body?: string) => useToasts.getState().push({ tone: "success", title, body }),
  error: (title: string, body?: string) => useToasts.getState().push({ tone: "error", title, body }),
};

const edge: Record<ToastTone, string> = {
  info: "before:bg-ledger-400",
  success: "before:bg-moss-500",
  error: "before:bg-signal-500",
};

/** Toasts arrive like paper slips pushed across the desk. */
export function Toaster() {
  const { items, dismiss } = useToasts();
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2"
    >
      <AnimatePresence initial={false}>
        {items.map((t) => (
          <motion.div
            key={t.id}
            layout
            role={t.tone === "error" ? "alert" : "status"}
            initial={{ opacity: 0, y: 12, rotate: -0.6 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.28, ease: [0.22, 0.61, 0.36, 1] }}
            className={cn(
              "pointer-events-auto relative flex items-start gap-3 border border-ink-700 bg-ink-900 py-3 pl-5 pr-3",
              "shadow-[0_18px_40px_-20px_rgb(0_0_0/0.8)]",
              "before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
              edge[t.tone],
            )}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-paper-100">{t.title}</p>
              {t.body && <p className="mt-0.5 text-xs text-paper-300">{t.body}</p>}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              className="rounded p-1 text-paper-500 hover:text-paper-100"
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
