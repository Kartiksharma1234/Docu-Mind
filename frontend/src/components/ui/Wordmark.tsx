import { cn } from "@/lib/cn";

/** "DocuMind" set in Fraunces with a lamp-dot over the M, the only amber in the mark. */
export function Wordmark({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <span
      className={cn(
        "relative inline-flex w-fit self-start items-baseline font-display leading-none tracking-[-0.02em] text-paper-100",
        size === "lg" ? "text-3xl" : "text-xl",
        className,
      )}
      style={{ fontVariationSettings: '"opsz" 72, "SOFT" 100, "WONK" 1', fontWeight: 420 }}
    >
      <span>Docu</span>
      <span className="italic" style={{ fontWeight: 340 }}>
        Mind
      </span>
      <span
        aria-hidden
        className={cn(
          "absolute rounded-full bg-lamp-400 shadow-[0_0_12px_2px_rgb(242_165_65/0.45)]",
          size === "lg" ? "-right-3 top-0 h-2 w-2" : "-right-2 top-0 h-1.5 w-1.5",
        )}
      />
    </span>
  );
}
