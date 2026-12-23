import { AnimatePresence, motion as fm } from "framer-motion";
import { useActiveChapter } from "../chapters/useChapter";
import { useStage } from "../stage";

/**
 * For browsers without WebGL: pre-rendered stills of the real scene (one per chapter), placed in
 * the same stage the 3D hero would occupy so the layout is identical.
 */
export function StaticFallback() {
  const chapter = useActiveChapter();
  const rect = useStage((s) => s.rect);
  return (
    <div className="fixed inset-0 bg-ink-950" aria-hidden>
      {rect && (
        <AnimatePresence initial={false}>
          <fm.img
            key={chapter}
            src={`/fallback/ch${chapter}.webp`}
            alt=""
            className="absolute object-contain"
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              // Feather the still's edges into the page so it never reads as a boxed picture.
              maskImage: "radial-gradient(ellipse 50% 50% at 50% 50%, #000 62%, transparent 100%)",
              WebkitMaskImage: "radial-gradient(ellipse 50% 50% at 50% 50%, #000 62%, transparent 100%)",
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
          />
        </AnimatePresence>
      )}
    </div>
  );
}
