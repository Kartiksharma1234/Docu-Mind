import { create } from "zustand";

export type CursorLabel = "drag" | "open" | "scroll" | null;

/** What the custom cursor should say right now (set by 3D hovers and `data-cursor` elements). */
export const useCursor = create<{ label: CursorLabel; set: (label: CursorLabel) => void }>((set) => ({
  label: null,
  set: (label) => set({ label }),
}));
