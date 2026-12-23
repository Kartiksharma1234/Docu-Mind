import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion as fm, useReducedMotion } from "framer-motion";
import { ArrowUpRight } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { ease, motion } from "@/motion.config";
import { CountUp } from "@/components/ui/CountUp";
import { Wordmark } from "@/components/ui/Wordmark";
import { CHAPTERS, LAST_CHAPTER, useActiveChapter, useStory } from "@/three/chapters/useChapter";
import { useStage } from "@/three/stage";
import { CircleButton } from "./CircleButton";
import { COPY } from "./content";
import { PREVIEWS } from "./Previews";

const SUP = ["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷"];
const label = "catalogue text-[10.5px] tracking-[0.12em] text-paper-100/55";

/** Publishes this element's box as the 3D stage, so the camera frames the hero inside it. */
function Stage({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const setRect = useStage((s) => s.setRect);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Desktop and mobile layouts each have a stage; only the one actually on screen publishes.
    let publishing = false;
    const publish = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      publishing = true;
      setRect({ x: r.left, y: r.top, width: r.width, height: r.height });
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    window.addEventListener("resize", publish);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", publish);
      if (publishing) setRect(null);
    };
  }, [setRect]);
  return <div ref={ref} aria-hidden className={cn("pointer-events-none", className)} data-stage />;
}

function Fade({ id, children, className }: { id: string | number; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <fm.div
        key={id}
        className={className}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, filter: "blur(4px)" }}
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, filter: "blur(3px)" }}
        transition={{ duration: motion.ui.fade, ease: ease.archive }}
      >
        {children}
      </fm.div>
    </AnimatePresence>
  );
}

function Dots({ active, onPick }: { active: number; onPick: (i: number) => void }) {
  return (
    <div className="flex items-center gap-1.5" role="tablist" aria-label="Chapters">
      {CHAPTERS.map((c, i) => (
        <button
          key={c.id}
          role="tab"
          aria-selected={i === active}
          aria-label={`${c.no} ${c.title}`}
          onClick={() => onPick(i)}
          className="group grid h-5 w-3 place-items-center"
          data-cursor="open"
        >
          <span
            className={cn(
              "block h-[6px] w-[6px] rounded-full border transition-colors duration-300",
              i <= active ? "border-paper-100 bg-paper-100" : "border-paper-100/45 bg-transparent group-hover:border-paper-100",
              i === active && "border-lamp-400 bg-lamp-400",
            )}
          />
        </button>
      ))}
    </div>
  );
}

function VerticalNav({ active, onPick }: { active: number; onPick: (i: number) => void }) {
  return (
    <nav aria-label="Chapters" className="text-right">
      <ul className="space-y-[3px]">
        {CHAPTERS.slice(0, LAST_CHAPTER).map((c, i) => {
          const on = i === active || (i === 0 && active === LAST_CHAPTER);
          return (
            <li key={c.id}>
              <button
                onClick={() => onPick(i)}
                data-cursor="open"
                className={cn(label, "inline-flex items-center gap-1.5 transition-colors duration-300 hover:text-paper-100", on && "text-paper-100")}
              >
                {on && <span aria-hidden className="text-lamp-400">→</span>}
                {c.nav}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The big, light index of modules on the left: the active one bright, the rest dimmed. */
function IndexList({ active, onPick }: { active: number; onPick: (i: number) => void }) {
  return (
    <ol className="space-y-1" aria-label="What DocuMind does">
      {CHAPTERS.slice(1, LAST_CHAPTER).map((c, k) => {
        const i = k + 1;
        const on = i === active;
        return (
          <li key={c.id}>
            <button
              onClick={() => onPick(i)}
              data-cursor="open"
              aria-current={on ? "step" : undefined}
              className={cn(
                "font-display leading-[1.02] tracking-[-0.02em] transition-[color,transform] duration-500 ease-archive",
                "text-[clamp(1.75rem,3.1vw,3.4rem)]",
                on ? "translate-x-2 text-paper-100" : "text-paper-100/40 hover:text-paper-100/75",
              )}
              style={{ fontWeight: 300, fontVariationSettings: '"opsz" 144, "SOFT" 40' }}
            >
              {c.title}
              <sup className="figures ml-1 align-super text-[0.32em] tracking-normal text-lamp-400/90">{SUP[i]}</sup>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Headline({ chapter }: { chapter: number }) {
  return chapter === LAST_CHAPTER ? (
    <h2 className="font-display text-[clamp(2.2rem,3.6vw,3.9rem)] leading-[1.02] text-paper-100" style={{ fontWeight: 300 }}>
      Your archive <em className="display-wonk text-lamp-400">is waiting.</em>
    </h2>
  ) : (
    <h1 className="font-display text-[clamp(2.2rem,3.6vw,3.9rem)] leading-[1.02] text-paper-100" style={{ fontWeight: 300 }}>
      Read less.
      <br />
      Know more.
      <br />
      <em className="display-wonk text-lamp-400">Trust every number.</em>
    </h1>
  );
}

function Detail({ chapter }: { chapter: number }) {
  const copy = COPY[chapter]!;
  const Preview = PREVIEWS[chapter]!;
  const growth = useStory((s) => s.growth);
  const stat = chapter === 5 ? { ...copy.stat, value: `₹${(500 * (1 + growth)).toFixed(0)} cr` } : copy.stat;
  return (
    <div className="space-y-5">
      <p className={label}>
        <span className="text-lamp-400">FIG. {CHAPTERS[chapter]!.no}</span> — {copy.label}
      </p>
      <div>
        <h2 className="font-display text-[1.65rem] leading-tight text-paper-100" style={{ fontWeight: 350 }}>
          {copy.heading}
        </h2>
        <p className="mt-2 max-w-[22rem] text-[0.9rem] leading-6 text-paper-300">{copy.body}</p>
      </div>
      {stat.value && (
        <div>
          <p className="figures text-[1.75rem] leading-none text-paper-100">{stat.value}</p>
          <p className={`${label} mt-1.5`}>{stat.caption}</p>
        </div>
      )}
      <Preview />
    </div>
  );
}

function PagesCounter({ pages }: { pages: number | null }) {
  return (
    <p className={cn(label, "flex items-baseline gap-3")}>
      Pages catalogued
      <span className="figures text-[11px] tracking-[0.08em] text-paper-100">{pages === null ? "—" : <CountUp value={pages} />}</span>
    </p>
  );
}

export interface LandingLayoutProps {
  goTo: (chapter: number) => void;
  pages: number | null;
}

/**
 * The editorial frame around the hero: corner anchors, index list, detail panel, circular buttons
 * and chapter dots on a 12-column grid. The stage cell in the middle is reserved for the 3D object.
 */
export function LandingLayout({ goTo, pages }: LandingLayoutProps) {
  const active = useActiveChapter();
  const last = active === LAST_CHAPTER;

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowRight") goTo(Math.min(active + 1, LAST_CHAPTER));
      if (e.key === "ArrowLeft") goTo(Math.max(active - 1, 0));
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [active, goTo]);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto">
      {/* ---------------- desktop / tablet: 12-column frame ---------------- */}
      <div className="hidden h-full grid-cols-12 grid-rows-[auto_minmax(0,1fr)_auto] gap-x-6 px-8 py-7 md:grid lg:px-12 xl:px-14">
        <div className="col-span-3 self-start">
          <Link to="/" aria-label="DocuMind home" data-cursor="open" onClick={() => goTo(0)}>
            <Wordmark />
          </Link>
        </div>
        <p className={cn(label, "col-span-6 self-start pt-1.5 text-center")}>Est. 2026 · Document intelligence</p>
        <div className="col-span-3 justify-self-end pt-1">
          <VerticalNav active={active} onPick={goTo} />
        </div>

        {/* Left: headline in the intro and finale, the module index everywhere else */}
        <div className="col-span-3 flex min-h-0 flex-col justify-center lg:col-span-3">
          <Fade id={active === 0 ? "intro" : last ? "begin" : "index"}>
            {active === 0 || last ? <Headline chapter={active} /> : <IndexList active={active} onPick={goTo} />}
          </Fade>
        </div>

        {/* Centre: the stage, reserved for the 3D hero */}
        <div className="col-span-6 flex min-h-0 py-4">
          <Stage className="h-full min-w-0 flex-1" />
        </div>

        <aside className="col-span-3 flex min-h-0 flex-col justify-center" aria-live="polite">
          <Fade id={active}>
            <Detail chapter={active} />
          </Fade>
        </aside>

        <div className="col-span-3 self-end pb-[38px]">
          <Link to="/library" aria-label="Enter the archive" data-cursor="open" className="inline-flex text-paper-100/70 hover:text-lamp-400">
            <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="col-span-6 flex items-end justify-center gap-10 self-end">
          <div className="hidden w-[92px] lg:block">
            {active > 0 && (
              <CircleButton size={92} onClick={() => goTo(active - 1)} aria-label="Previous chapter">
                Back
              </CircleButton>
            )}
          </div>
          <div className="pb-[38px]">
            <PagesCounter pages={pages} />
          </div>
          <div className="hidden w-[92px] lg:block">
            {!last && (
              <CircleButton size={92} onClick={() => goTo(active + 1)} aria-label="Next chapter">
                {active === 0 ? "Begin" : "Next"}
              </CircleButton>
            )}
          </div>
        </div>
        <div className="col-span-3 flex justify-end self-end pb-[34px]">
          <Dots active={active} onPick={goTo} />
        </div>
      </div>

      {/* ---------------- mobile: stacked like a phone page ---------------- */}
      <div className="flex h-full flex-col px-4 pb-4 pt-4 md:hidden">
        <div className="flex items-start justify-between">
          <Link to="/" aria-label="DocuMind home" onClick={() => goTo(0)}>
            <Wordmark />
          </Link>
          <p className={cn(label, "text-right")}>
            <span className="text-lamp-400">{CHAPTERS[active]!.no}</span> · {CHAPTERS[active]!.nav}
          </p>
        </div>
        <Stage className="mt-3 min-h-0 flex-[1.15]" />
        <div className="min-h-0 flex-1 overflow-hidden pt-3">
          <Fade id={active} className="space-y-3">
            {active === 0 || last ? (
              <div className="[&_h1]:text-[2.1rem] [&_h2]:text-[2.1rem]">
                <Headline chapter={active} />
              </div>
            ) : (
              <p className="font-display text-[2.1rem] leading-none text-paper-100" style={{ fontWeight: 300 }}>
                {CHAPTERS[active]!.title}
                <sup className="figures ml-1 text-[0.4em] text-lamp-400">{SUP[active]}</sup>
              </p>
            )}
            <p className="text-sm leading-6 text-paper-300">{COPY[active]!.body}</p>
            {last ? (
              <div className="pt-1">{(() => { const P = PREVIEWS[LAST_CHAPTER]!; return <P />; })()}</div>
            ) : active === 5 ? (
              (() => { const P = PREVIEWS[5]!; return <P />; })()
            ) : null}
          </Fade>
        </div>
        <div className="flex items-center justify-between pt-3">
          <PagesCounter pages={pages} />
          <Dots active={active} onPick={goTo} />
        </div>
      </div>
    </div>
  );
}
