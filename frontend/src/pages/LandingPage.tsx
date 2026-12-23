import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import Lenis from "lenis";
import { useAuthStore } from "@/lib/auth-store";
import { motion } from "@/motion.config";
import { LandingLayout } from "@/components/landing/LandingLayout";
import { Preloader } from "@/components/landing/Preloader";
import { useActiveWorkspace, useDocuments } from "@/features/library/queries";
import { LAST_CHAPTER, useStory } from "@/three/chapters/useChapter";
import { StaticFallback } from "@/three/fallback/StaticFallback";
import { ensurePrintFonts } from "@/three/folio/fonts";
import { hasWebGL } from "@/three/quality";

// three.js and the scene load in their own chunk; the HTML frame paints first.
const loadExperience = () => import("@/three/Experience");
const Experience = lazy(loadExperience);

/** Real page count from the reader's archive when there is one; `null` when nobody is signed in. */
function usePagesCatalogued(): number | null {
  const signedIn = useAuthStore((s) => s.status === "authenticated");
  const { workspace } = useActiveWorkspace(signedIn);
  const docs = useDocuments(signedIn ? workspace?.id : undefined);
  if (!signedIn || !docs.data) return null;
  return docs.data.reduce((sum, d) => sum + (d.pages ?? 0), 0);
}

export function LandingPage() {
  const reduce = useReducedMotion() ?? false;
  const [webgl] = useState(hasWebGL);
  const [loaded, setLoaded] = useState({ chunk: false, fonts: false, sheets: 0, scene: false, bailed: false });
  const [preloaded, setPreloaded] = useState(false);
  const lenis = useRef<Lenis | null>(null);
  const pages = usePagesCatalogued();

  // Loading: the 3D chunk (45%), the print fonts (20%), the first rendered frames (35%).
  useEffect(() => {
    const mark = (key: "chunk" | "fonts" | "scene" | "bailed") => setLoaded((l) => ({ ...l, [key]: true }));
    void ensurePrintFonts().then(() => mark("fonts"));
    if (webgl) {
      // Load the 3D chunk, then paint the printed sheets in small steps before the canvas mounts.
      void loadExperience()
        .then(() => mark("chunk"))
        .then(() => Promise.all([import("@/three/folio/print"), import("@/three/folio/poses")]))
        .then(([{ prepareSheets }, { DESKTOP_SHEETS, MOBILE_SHEETS }]) => {
          const kinds = window.matchMedia("(max-width: 767px)").matches ? MOBILE_SHEETS : DESKTOP_SHEETS;
          return prepareSheets(kinds, (f) => setLoaded((l) => ({ ...l, sheets: f })));
        });
    } else setLoaded((l) => ({ ...l, chunk: true, sheets: 1, scene: true }));
    // Never trap the reader behind the preloader: release after 8s even on a very slow connection.
    const bail = window.setTimeout(() => mark("bailed"), 8000);
    return () => window.clearTimeout(bail);
  }, [webgl]); // eslint-disable-line react-hooks/exhaustive-deps
  const progress = (loaded.chunk ? 0.35 : 0) + (loaded.fonts ? 0.15 : 0) + loaded.sheets * 0.25 + (loaded.scene ? 0.25 : 0);
  const ready = (loaded.chunk && loaded.fonts && loaded.sheets >= 1 && loaded.scene) || loaded.bailed;

  // Scroll → story progress. Lenis smooths wheel/touch; reduced motion keeps native scrolling.
  useEffect(() => {
    const set = useStory.getState().setProgress;
    const sync = () => set(window.scrollY / window.innerHeight);
    if (reduce) {
      window.addEventListener("scroll", sync, { passive: true });
      sync();
      return () => window.removeEventListener("scroll", sync);
    }
    const l = new Lenis({ lerp: motion.scroll.lerp, wheelMultiplier: motion.scroll.wheelMultiplier });
    lenis.current = l;
    l.on("scroll", sync);
    let raf = 0;
    const loop = (t: number) => {
      l.raf(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    sync();
    return () => {
      cancelAnimationFrame(raf);
      l.destroy();
      lenis.current = null;
    };
  }, [reduce]);

  // Start each visit at the top with the lamp off; it clicks on when the preloader lifts.
  useEffect(() => {
    window.scrollTo(0, 0);
    useStory.setState({ progress: 0, lampOn: false });
    return () => useStory.setState({ lampOn: false });
  }, []);

  const goTo = useCallback(
    (chapter: number) => {
      const y = Math.min(Math.max(chapter, 0), LAST_CHAPTER) * window.innerHeight;
      if (lenis.current) lenis.current.scrollTo(y, { duration: 1.4 });
      else window.scrollTo({ top: y, behavior: reduce ? "auto" : "smooth" });
    },
    [reduce],
  );

  return (
    <div className="relative">
      {webgl ? (
        loaded.sheets >= 1 && <Suspense fallback={null}>
          <Experience reducedMotion={reduce} onReady={() => setLoaded((l) => ({ ...l, scene: true }))} />
        </Suspense>
      ) : (
        <StaticFallback />
      )}

      <LandingLayout goTo={goTo} pages={pages} />

      {/* The scroll track: one viewport per chapter. The story itself is drawn by the fixed layers. */}
      <div aria-hidden style={{ height: `${(LAST_CHAPTER + 1) * 100}vh` }} />

      {!preloaded && (
        <Preloader
          progress={progress}
          done={ready}
          onFinished={() => {
            setPreloaded(true);
            useStory.getState().switchLampOn();
          }}
        />
      )}
    </div>
  );
}
