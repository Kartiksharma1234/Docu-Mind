import { forwardRef, useRef, useState, type ButtonHTMLAttributes, type PointerEvent } from "react";
import { motion as fm, useMotionValue, useReducedMotion, useSpring } from "framer-motion";
import { cn } from "@/lib/cn";
import { motion } from "@/motion.config";

export interface CircleButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: number;
  tone?: "ring" | "lamp";
}

/**
 * A thin 1px ring. On hover it fills with amber light from the side the cursor came in,
 * and the whole button leans toward the cursor (magnetic), springing back when it leaves.
 */
export const CircleButton = forwardRef<HTMLButtonElement, CircleButtonProps>(function CircleButton(
  { size = 120, tone = "ring", className, children, onPointerMove, onPointerEnter, onPointerLeave, style, ...rest },
  ref,
) {
  const reduce = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 220, damping: 18, mass: 0.6 });
  const sy = useSpring(y, { stiffness: 220, damping: 18, mass: 0.6 });
  const [origin, setOrigin] = useState({ x: 50, y: 50 });
  const [lit, setLit] = useState(false);
  const box = useRef<DOMRect | null>(null);

  const local = (e: PointerEvent<HTMLButtonElement>) => {
    const r = (box.current ??= e.currentTarget.getBoundingClientRect());
    return { dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2), r };
  };

  return (
    <fm.button
      ref={ref}
      type="button"
      data-cursor="open"
      style={{ width: size, height: size, x: reduce ? 0 : sx, y: reduce ? 0 : sy, ...(style as object) }}
      onPointerEnter={(e) => {
        box.current = e.currentTarget.getBoundingClientRect();
        const { dx, dy, r } = local(e);
        setOrigin({ x: 50 + (dx / r.width) * 100, y: 50 + (dy / r.height) * 100 });
        setLit(true);
        onPointerEnter?.(e);
      }}
      onPointerMove={(e) => {
        const { dx, dy } = local(e);
        x.set(dx * motion.magnetic.strength);
        y.set(dy * motion.magnetic.strength);
        onPointerMove?.(e);
      }}
      onPointerLeave={(e) => {
        x.set(0);
        y.set(0);
        setLit(false);
        box.current = null;
        onPointerLeave?.(e);
      }}
      className={cn(
        "group relative isolate inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full",
        "border text-sm tracking-[0.01em] transition-colors duration-300",
        tone === "lamp" ? "border-lamp-400/70 text-paper-100" : "border-paper-100/25 text-paper-100 hover:border-lamp-400/60",
        "hover:text-ink-950 focus-visible:outline-offset-4",
        className,
      )}
      {...(rest as object)}
    >
      <span
        aria-hidden
        className="absolute inset-0 -z-10 rounded-full transition-[clip-path,opacity] duration-500 ease-settle"
        style={{
          background: "radial-gradient(circle at var(--ox) var(--oy), #F6BD6B 0%, #F2A541 45%, #D98B2B 100%)",
          clipPath: lit ? `circle(150% at ${origin.x}% ${origin.y}%)` : `circle(0% at ${origin.x}% ${origin.y}%)`,
          ["--ox" as string]: `${origin.x}%`,
          ["--oy" as string]: `${origin.y}%`,
        }}
      />
      <span className="relative">{children}</span>
    </fm.button>
  );
});
