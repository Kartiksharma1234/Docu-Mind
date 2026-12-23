import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion as fm, useReducedMotion } from "framer-motion";
import { ease, motion } from "@/motion.config";

/**
 * A dark room, a mono counter and a filament warming up. The counter tracks real loading
 * (`progress`, 0…1) and never runs ahead of it; when everything is in, the filament blooms into
 * the hero and the preloader lifts.
 */
export function Preloader({ progress, done, onFinished }: { progress: number; done: boolean; onFinished: () => void }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const started = useRef(performance.now());
  const finished = useRef(false);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setShown((s) => {
        const target = done ? 100 : Math.min(99, Math.floor(progress * 100));
        return s + Math.max(0, Math.ceil((target - s) * 0.18));
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [progress, done]);

  useEffect(() => {
    if (!done || shown < 100 || finished.current) return;
    const wait = Math.max(0, motion.preloader.minDuration * 1000 - (performance.now() - started.current));
    const id = window.setTimeout(() => {
      finished.current = true;
      setLeaving(true);
    }, wait);
    return () => window.clearTimeout(id);
  }, [done, shown]);

  const warmth = shown / 100;

  return (
    <AnimatePresence onExitComplete={onFinished}>
      {!leaving && (
        <fm.div
          key="preloader"
          role="progressbar"
          aria-label="Loading the reading room"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={shown}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-950"
          exit={reduce ? { opacity: 0 } : { opacity: 0, transition: { duration: motion.preloader.bloom, ease: ease.archive, delay: 0.25 } }}
        >
          {/* Filament: dim ember → warm amber as loading completes */}
          <div className="relative flex flex-col items-center">
            <fm.div
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-[34px] h-[46vmax] w-[46vmax] -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ background: "radial-gradient(circle, rgb(242 165 65 / 0.55), rgb(242 165 65 / 0.12) 30%, transparent 62%)" }}
              initial={{ opacity: 0, scale: 0.15 }}
              animate={{ opacity: 0.12 + warmth * 0.25, scale: 0.15 + warmth * 0.12 }}
              exit={reduce ? undefined : { opacity: 0.9, scale: 2.6, transition: { duration: motion.preloader.bloom, ease: ease.settle } }}
            />
            <svg width="44" height="68" viewBox="0 0 44 68" aria-hidden className="relative">
              <path d="M22 4 C 9 4, 4 15, 4 24 C 4 33, 11 38, 13 46 L 31 46 C 33 38, 40 33, 40 24 C 40 15, 35 4, 22 4 Z" fill="none" stroke="rgb(239 232 218 / 0.22)" strokeWidth="1" />
              <path d="M15 52 H 29 M 16 57 H 28 M 18 62 H 26" stroke="rgb(239 232 218 / 0.22)" strokeWidth="1" />
              <path
                d="M17 46 L 17 30 L 19 24 L 21 30 L 23 24 L 25 30 L 27 24 L 27 46"
                fill="none"
                strokeWidth="1.4"
                strokeLinejoin="round"
                style={{
                  stroke: `rgb(${180 + 62 * warmth} ${70 + 95 * warmth} ${40 + 25 * warmth})`,
                  filter: `drop-shadow(0 0 ${2 + warmth * 7}px rgb(242 165 65 / ${0.25 + warmth * 0.6}))`,
                }}
              />
            </svg>
            <p className="figures relative mt-8 text-sm tracking-[0.3em] text-paper-100/80" aria-hidden>
              {String(shown).padStart(3, "0")}
            </p>
            <p className="catalogue relative mt-2 text-[10px] text-paper-100/45">Warming the lamp</p>
          </div>
        </fm.div>
      )}
    </AnimatePresence>
  );
}
