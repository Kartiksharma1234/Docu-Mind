import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";
import { motion } from "@/motion.config";
import { useCursor, type CursorLabel } from "./cursor-store";

const INTERACTIVE = "a, button, [role='tab'], [data-cursor], input[type='range'], select, label[for]";

/**
 * A small amber dot with a thin trailing ring. The ring grows over anything clickable and shows a
 * label (DRAG / OPEN / SCROLL) where it helps. Only on fine pointers; never under reduced motion.
 */
export function Cursor() {
  const reduce = useReducedMotion();
  const [enabled, setEnabled] = useState(false);
  const dot = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const [hot, setHot] = useState(false);
  const [domLabel, setDomLabel] = useState<CursorLabel>(null);
  const [visible, setVisible] = useState(false);
  const sceneLabel = useCursor((s) => s.label);

  useEffect(() => {
    const mq = window.matchMedia("(pointer: fine)");
    const sync = () => setEnabled(mq.matches && !reduce);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [reduce]);

  useEffect(() => {
    document.documentElement.classList.toggle("custom-cursor", enabled);
    if (!enabled) return;
    let x = -100, y = -100, rx = -100, ry = -100, raf = 0;
    const loop = () => {
      const k = 1 - Math.exp(-16 / (motion.cursor.ringDamp * 1000));
      rx += (x - rx) * k;
      ry += (y - ry) * k;
      if (dot.current) dot.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      if (ring.current) ring.current.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      raf = Math.abs(x - rx) + Math.abs(y - ry) > 0.2 ? requestAnimationFrame(loop) : 0;
    };
    const move = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      setVisible(true);
      if (!raf) raf = requestAnimationFrame(loop);
      const el = (e.target as Element | null)?.closest?.(INTERACTIVE);
      setHot(Boolean(el));
      setDomLabel(((el?.getAttribute("data-cursor") as CursorLabel) ?? null) || null);
    };
    const leave = () => setVisible(false);
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", leave);
      cancelAnimationFrame(raf);
      document.documentElement.classList.remove("custom-cursor");
    };
  }, [enabled]);

  if (!enabled) return null;
  const label = domLabel === "open" ? null : (domLabel ?? sceneLabel);
  const grow = hot || Boolean(sceneLabel);

  return (
    <div aria-hidden className={cn("pointer-events-none fixed inset-0 z-[90] transition-opacity duration-300", visible ? "opacity-100" : "opacity-0")}>
      <div ref={ring} className="absolute left-0 top-0">
        <div
          className={cn(
            "grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border transition-[width,height,border-color,background-color] duration-300 ease-settle",
            grow ? "h-16 w-16 border-lamp-400/70 bg-lamp-400/[0.06]" : "h-7 w-7 border-paper-100/35",
          )}
        >
          {label && <span className="catalogue text-[9px] text-lamp-300">{label}</span>}
        </div>
      </div>
      <div ref={dot} className="absolute left-0 top-0">
        <div className={cn("h-[5px] w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-lamp-400 shadow-[0_0_8px_1px_rgb(242_165_65/0.6)] transition-opacity", label && "opacity-0")} />
      </div>
    </div>
  );
}
