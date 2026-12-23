import { create } from "zustand";
import { motion } from "@/motion.config";

export const CHAPTERS = [
  { id: "intro", no: "00", nav: "Archive", title: "Intro" },
  { id: "ask", no: "01", nav: "Ask", title: "Ask" },
  { id: "compare", no: "02", nav: "Compare", title: "Compare" },
  { id: "verify", no: "03", nav: "Verify", title: "Verify" },
  { id: "analyse", no: "04", nav: "Analyse", title: "Analyse" },
  { id: "simulate", no: "05", nav: "Simulate", title: "Simulate" },
  { id: "assess", no: "06", nav: "Assess", title: "Assess" },
  { id: "begin", no: "07", nav: "Begin", title: "Begin" },
] as const;

export type ChapterId = (typeof CHAPTERS)[number]["id"];
export const LAST_CHAPTER = CHAPTERS.length - 1;

interface StoryState {
  /** Continuous scroll position in chapters: 0 = top of Intro, 7 = Begin. */
  progress: number;
  /** Simulate chapter: projected FY26 revenue growth, -0.1 … 0.3. */
  growth: number;
  /** 0 → 1 once the lamp has clicked on after the preloader. */
  lampOn: boolean;
  setProgress: (p: number) => void;
  setGrowth: (g: number) => void;
  switchLampOn: () => void;
}

/**
 * The single source of truth for the scroll story. The 3D scene reads it inside `useFrame`
 * (no React re-render per frame); HTML components subscribe to the rounded chapter.
 */
export const useStory = create<StoryState>((set) => ({
  progress: 0,
  growth: 0.12,
  lampOn: false,
  setProgress: (progress) => set({ progress: Math.min(Math.max(progress, 0), LAST_CHAPTER) }),
  setGrowth: (growth) => set({ growth: Math.min(Math.max(growth, -0.1), 0.3) }),
  switchLampOn: () => set({ lampOn: true }),
}));

/** The chapter on screen: flips at the midpoint of the 3D morph so words and object change together. */
export function activeChapterOf(progress: number): number {
  const { from, to, t } = chapterBlend(progress);
  return t >= 0.5 ? to : from;
}

export function useActiveChapter(): number {
  return useStory((s) => activeChapterOf(s.progress));
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * Split continuous progress into (from, to, t): `t` is 0 while a chapter holds and eases 0 → 1
 * only inside the morph window, so each chapter rests before the next one begins.
 */
export function chapterBlend(progress: number): { from: number; to: number; t: number } {
  const from = Math.min(Math.floor(progress), LAST_CHAPTER);
  const to = Math.min(from + 1, LAST_CHAPTER);
  const frac = progress - from;
  const { morphStart, morphEnd } = motion.chapter;
  const raw = Math.min(Math.max((frac - morphStart) / (morphEnd - morphStart), 0), 1);
  return { from, to, t: smooth(raw) };
}

/** How present a given chapter is right now, 0 … 1 (for fading chapter-specific details). */
export function chapterWeight(progress: number, chapter: number): number {
  const { from, to, t } = chapterBlend(progress);
  if (from === chapter && to === chapter) return 1;
  if (from === chapter) return 1 - t;
  if (to === chapter) return t;
  return 0;
}
