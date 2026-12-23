import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";

interface ScribbleProps {
  className?: string;
  /** Delay before the pen stroke draws, in seconds. */
  delay?: number;
}

function useStroke(delay: number) {
  const reduce = useReducedMotion();
  return reduce
    ? { initial: false as const }
    : {
        initial: { pathLength: 0, opacity: 0 },
        animate: { pathLength: 1, opacity: 1 },
        transition: { duration: 0.9, delay, ease: [0.65, 0, 0.35, 1] },
      };
}

const strokeProps = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  vectorEffect: "non-scaling-stroke" as const,
};

/** A hand-drawn amber underline, slightly uneven, with a return flick. */
export function ScribbleUnderline({ className, delay = 0.3 }: ScribbleProps) {
  const stroke = useStroke(delay);
  return (
    <svg viewBox="0 0 300 24" preserveAspectRatio="none" aria-hidden className={cn("text-lamp-400", className)}>
      <motion.path
        d="M3 15 C 52 9, 108 11, 160 10 S 262 7, 296 9 M 288 13 C 230 16, 160 18, 70 19"
        strokeWidth={2.2}
        {...strokeProps}
        {...stroke}
      />
    </svg>
  );
}

/** A loose pen circle, the kind an analyst draws around a number that matters. */
export function ScribbleCircle({ className, delay = 0.3 }: ScribbleProps) {
  const stroke = useStroke(delay);
  return (
    <svg viewBox="0 0 200 100" preserveAspectRatio="none" aria-hidden className={cn("text-lamp-400", className)}>
      <motion.path
        d="M118 8 C 60 2, 10 22, 8 50 C 6 82, 70 96, 120 92 C 170 88, 196 66, 192 44 C 188 20, 140 6, 92 12"
        strokeWidth={2}
        {...strokeProps}
        {...stroke}
      />
    </svg>
  );
}

/** A margin arrow that curls toward its target. */
export function ScribbleArrow({ className, delay = 0.3 }: ScribbleProps) {
  const stroke = useStroke(delay);
  return (
    <svg viewBox="0 0 120 80" aria-hidden className={cn("text-lamp-400", className)}>
      <motion.path
        d="M8 10 C 30 60, 70 70, 108 60 M 96 50 L 109 60 L 95 69"
        strokeWidth={2}
        {...strokeProps}
        {...stroke}
      />
    </svg>
  );
}
