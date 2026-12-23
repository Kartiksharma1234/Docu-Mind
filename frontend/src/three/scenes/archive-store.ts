import { create } from "zustand";

/** Set by the empty Archive while its "waiting sheet" slot is on screen. */
export const useArchiveScene = create<{ waiting: boolean; setWaiting: (w: boolean) => void }>((set) => ({
  waiting: false,
  setWaiting: (waiting) => set({ waiting }),
}));
