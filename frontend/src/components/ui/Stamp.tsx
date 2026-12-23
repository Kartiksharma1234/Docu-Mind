import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type StampTone = "lamp" | "signal" | "moss" | "ledger" | "muted";

const tones: Record<StampTone, string> = {
  lamp: "text-lamp-400 border-lamp-400/60",
  signal: "text-signal-400 border-signal-500/70",
  moss: "text-moss-400 border-moss-500/70",
  ledger: "text-ledger-400 border-ledger-400/60",
  muted: "text-paper-500 border-ink-700",
};

/** An ink-stamp status mark: mono caps in a sharp box, set very slightly off-square. */
export function Stamp({
  tone = "muted",
  tilt = false,
  children,
  className,
}: {
  tone?: StampTone;
  tilt?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "catalogue inline-flex items-center gap-1.5 border px-1.5 py-px",
        tilt && "-rotate-[1.5deg]",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
