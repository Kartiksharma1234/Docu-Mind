import { Suspense } from "react";
import { AnimatePresence, motion as fm, useReducedMotion } from "framer-motion";
import { useLocation, useOutlet } from "react-router-dom";
import { Cursor } from "@/components/ui/Cursor";
import { ease, motion } from "@/motion.config";

/** Top-level sections; moving between them turns the page. Moves inside a section don't. */
function sectionOf(path: string) {
  if (path === "/") return "landing";
  if (path === "/login" || path === "/register") return "auth";
  return "app";
}

const FULL = "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)";
// The leaving page folds away to the left along a slanted edge, like a sheet being turned.
const TURNED = "polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)";
const MID = "polygon(0% 0%, 46% 0%, 30% 100%, 0% 100%)";

export function RootLayout() {
  const location = useLocation();
  const outlet = useOutlet();
  const reduce = useReducedMotion();
  const section = sectionOf(location.pathname);

  return (
    <>
      <AnimatePresence mode="wait" initial={false}>
        <fm.div
          key={section}
          initial={reduce ? { opacity: 0 } : { opacity: 0 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, clipPath: FULL }}
          exit={
            reduce
              ? { opacity: 0, transition: { duration: 0.2 } }
              : { clipPath: [FULL, MID, TURNED], transition: { duration: motion.page.turn, ease: ease.pen, times: [0, 0.55, 1] } }
          }
          transition={{ duration: 0.35, ease: ease.archive }}
        >
          <Suspense fallback={<div className="min-h-screen bg-ink-950" />}>{outlet}</Suspense>
        </fm.div>
      </AnimatePresence>

      {/* The light sweep that rides the turning edge */}
      {!reduce && (
        <AnimatePresence initial={false}>
          <fm.div
            key={section}
            aria-hidden
            className="pointer-events-none fixed inset-y-0 z-[80] w-[22vw]"
            style={{
              background: "linear-gradient(90deg, transparent, rgb(242 165 65 / 0.16) 45%, rgb(255 236 200 / 0.28) 52%, transparent)",
              transform: "skewX(-12deg)",
              filter: "blur(10px)",
            }}
            initial={{ left: "110%", opacity: 0 }}
            animate={{ left: "-40%", opacity: [0, 1, 1, 0], transition: { duration: motion.page.sweep + 0.4, ease: ease.pen } }}
          />
        </AnimatePresence>
      )}
      <Cursor />
    </>
  );
}
