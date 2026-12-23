import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "lamp" | "quiet" | "bare";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

const variants: Record<Variant, string> = {
  lamp: "bg-lamp-400 text-ink-950 hover:bg-lamp-300 active:bg-lamp-500 shadow-[0_0_0_1px_rgb(18_16_14/0.4),0_8px_24px_-12px_rgb(242_165_65/0.55)]",
  quiet: "border border-ink-700 text-paper-100 hover:border-paper-500 hover:bg-ink-900",
  bare: "text-paper-300 hover:text-paper-100 underline-offset-4 hover:underline",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-xs gap-1.5",
  md: "h-10 px-4 text-sm gap-2",
  lg: "h-12 px-6 text-base gap-2.5",
};

/** Interactive elements carry the soft 6px radius; data surfaces stay sharp. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "lamp", size = "md", loading = false, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cn(
        "relative inline-flex select-none items-center justify-center rounded font-medium tracking-[0.01em]",
        "transition-[background-color,border-color,color,transform] duration-200 ease-archive",
        "active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
        variants[variant],
        variant !== "bare" && sizes[size],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {icon && <span className={cn("shrink-0", loading && "opacity-0")}>{icon}</span>}
      <span className={cn(loading && "opacity-0")}>{children}</span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center gap-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1 w-1 animate-pulse rounded-full bg-current"
              style={{ animationDelay: `${i * 160}ms` }}
            />
          ))}
        </span>
      )}
    </button>
  );
});
