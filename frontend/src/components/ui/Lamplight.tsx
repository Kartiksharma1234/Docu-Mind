import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { useUiStore } from "@/lib/ui-store";

/**
 * A soft warm glow that follows the cursor across dark surfaces (CSS only, no WebGL).
 * Under reduced motion it rests as a still pool of light in the upper left.
 */
export function Lamplight() {
  const enabled = useUiStore((s) => s.lamplight);
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!enabled || reduce) return;
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    let tx = window.innerWidth * 0.22;
    let ty = window.innerHeight * 0.18;
    let x = tx;
    let y = ty;

    const tick = () => {
      x += (tx - x) * 0.08;
      y += (ty - y) * 0.08;
      el.style.setProperty("--lamp-x", `${x}px`);
      el.style.setProperty("--lamp-y", `${y}px`);
      frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(tick) : 0;
    };
    const onMove = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      if (!frame) frame = requestAnimationFrame(tick);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, [enabled, reduce]);

  if (!enabled) return null;
  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        background:
          "radial-gradient(520px circle at var(--lamp-x) var(--lamp-y), rgb(242 165 65 / 0.075), rgb(242 165 65 / 0.025) 40%, transparent 70%)",
      }}
    />
  );
}
