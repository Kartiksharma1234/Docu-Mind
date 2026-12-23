import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

interface CatalogueLabelProps extends HTMLAttributes<HTMLSpanElement> {
  /** Figure number, rendered as `FIG. 01`. */
  fig?: number;
  children: string;
}

/** Small mono caps label, like an archive index card: `FIG. 01 — THE ARCHIVE`. */
export function CatalogueLabel({ fig, children, className, ...rest }: CatalogueLabelProps) {
  return (
    <span className={cn("catalogue text-paper-500", className)} {...rest}>
      {fig !== undefined && (
        <>
          <span className="text-lamp-400">FIG. {String(fig).padStart(2, "0")}</span>
          <span aria-hidden> — </span>
        </>
      )}
      {children}
    </span>
  );
}

/** A 1px hairline rule. */
export function Rule({ className, strong = false }: { className?: string; strong?: boolean }) {
  return (
    <hr className={cn("border-0 border-t", strong ? "border-paper-500/40" : "border-ink-700", className)} />
  );
}
