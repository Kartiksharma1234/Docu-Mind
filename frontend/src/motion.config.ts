/**
 * Every duration, easing and spring in the site lives here, so 3D and HTML motion share one tempo.
 * Seconds unless noted. Damping values are maath "smoothTime" (lower = snappier).
 */
export const ease = {
  archive: [0.22, 0.61, 0.36, 1] as const,
  settle: [0.16, 1, 0.3, 1] as const,
  pen: [0.65, 0, 0.35, 1] as const,
};

export const motion = {
  /** Scroll → chapter: morph happens inside this slice of each chapter's scroll, then holds. */
  chapter: { morphStart: 0.28, morphEnd: 0.82 },
  /** Lenis smooth scroll. */
  scroll: { lerp: 0.085, wheelMultiplier: 0.9 },

  folio: {
    /** How quickly sheets chase their scroll-driven target pose. */
    sheetDamp: 0.28,
    /** Extra lift (world units) as sheets travel between poses, so paper never slides through paper. */
    arcLift: 0.55,
    /** Stagger between sheets during a morph (fraction of the morph). */
    stagger: 0.07,
    breathe: { amplitude: 0.012, speed: 0.45 },
    hoverLift: 0.08,
    hoverDamp: 0.12,
    drag: { maxYaw: 0.55, maxPitch: 0.16, inertia: 0.92, sensitivity: 0.0045, returnDamp: 0.9 },
    overlayDamp: 0.22,
    barDamp: 0.35,
  },

  lamp: {
    /** Head follows the cursor with this damping. */
    headDamp: 0.32,
    /** How much the cursor (vs the chapter's focus point) steers the head. */
    cursorWeight: 0.55,
    intensityDamp: 0.4,
    /** Intro: delay, filament warm-up, the click, and the light sweep across the desk. */
    intro: { delay: 0.25, warm: 0.5, sweep: 1.4 },
    flickerHz: 0.0,
  },

  preloader: { minDuration: 0.9, bloom: 0.9 },
  page: { turn: 0.62, sweep: 0.5 },
  cursor: { dotDamp: 0.0, ringDamp: 0.12, grow: 0.25 },
  magnetic: { strength: 0.32, radius: 1.35 },
  ui: { fade: 0.45, stagger: 0.05, countUp: 0.9 },
} as const;
