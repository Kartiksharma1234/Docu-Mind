import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";

const fmt = new Intl.NumberFormat("en-IN");

/**
 * A tabular figure that counts from its previous value to the new one when it changes.
 * Assistive tech reads only the settled value; reduced motion jumps straight to it.
 */
export function CountUp({ value, className, duration = 0.9 }: { value: number; className?: string; duration?: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  // The number currently on screen, so an interrupted count continues from where it is.
  const displayed = useRef(value);

  useEffect(() => {
    const start = displayed.current;
    if (reduce || start === value) {
      displayed.current = value;
      setShown(value);
      return;
    }
    const controls = animate(start, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        displayed.current = v;
        setShown(Math.round(v));
      },
    });
    return () => controls.stop();
  }, [value, reduce, duration]);

  return (
    <span className={cn("figures", className)}>
      <span aria-hidden>{fmt.format(shown)}</span>
      <span className="sr-only">{fmt.format(value)}</span>
    </span>
  );
}
