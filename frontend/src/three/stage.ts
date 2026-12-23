import { create } from "zustand";

export interface StageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The rectangle (CSS px, viewport-relative) the HTML layout reserves for the 3D hero.
 * The camera frames the object inside it, so text around the stage can never sit on the object.
 */
export const useStage = create<{ rect: StageRect | null; setRect: (r: StageRect | null) => void }>((set) => ({
  rect: null,
  setRect: (rect) => set({ rect }),
}));
