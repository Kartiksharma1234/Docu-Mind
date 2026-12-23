import { SHEET_H, SHEET_T } from "./print";
import type { SheetKind } from "./print";

/**
 * Where everything sits in each chapter. Sheets use Euler order YXZ: yaw on the desk, then tilt
 * toward the camera (positive x tilts the printed face up toward the viewer).
 */
export interface Pose {
  p: [number, number, number];
  r: [number, number, number];
  curl: number;
}

export interface ChapterPose {
  sheets: Pose[];
  /** Cover hinge angle: 0 = closed over the stack, 1 = standing open behind it. */
  cover: number;
  /** Lamp brightness 0 … 1 and the point it looks at when the cursor isn't steering. */
  lamp: number;
  focus: [number, number, number];
}

export type FolioSheetKind = Exclude<SheetKind, "card">;
/** Desktop shows all six; mobile drops the chart page. */
export const DESKTOP_SHEETS: FolioSheetKind[] = ["pnl", "letter", "chart", "contractA", "contractB", "exam"];
export const MOBILE_SHEETS: FolioSheetKind[] = ["pnl", "letter", "contractA", "contractB", "exam"];

const STACK_Y = 0.055;
const STEP = SHEET_T * 1.12;
const READ_TILT = 1.12;
const jitter = [0.012, -0.018, 0.008, -0.01, 0.016, -0.006];

function stacked(i: number, order: number, z = 0.12): Pose {
  return { p: [0, STACK_Y + order * STEP, z], r: [0, jitter[i % jitter.length]!, 0], curl: 0.02 };
}

/** Sheets not in the spotlight rest as a loose pile at the back of the board. */
function resting(i: number, order: number): Pose {
  return { p: [0.05, STACK_Y + order * STEP, -0.15], r: [0, jitter[i % jitter.length]! * 2.5, 0], curl: 0.05 };
}

function idx(kinds: FolioSheetKind[], kind: FolioSheetKind) {
  return kinds.indexOf(kind);
}

/** Build the per-chapter poses for whichever sheets this device shows. */
export function buildPoses(kinds: FolioSheetKind[]): ChapterPose[] {
  const n = kinds.length;
  const all = (fn: (i: number, kind: FolioSheetKind) => Pose) => kinds.map((k, i) => fn(i, k));
  const restOrder = (i: number, featured: number[]) => {
    const others = kinds.map((_, k) => k).filter((k) => !featured.includes(k));
    return others.indexOf(i);
  };

  const pnl = idx(kinds, "pnl");
  const letter = idx(kinds, "letter");
  const contractA = idx(kinds, "contractA");
  const contractB = idx(kinds, "contractB");
  const exam = idx(kinds, "exam");

  // 00 Intro / 07 Begin: a closed folio with every sheet squared up inside it.
  const closed: ChapterPose = {
    sheets: all((i) => stacked(i, i)),
    cover: 0,
    lamp: 1,
    focus: [0, 0, 0.15],
  };

  // 01 Ask: the rest fan out like a hand of cards; the P&L glides forward to be read.
  const fanned = kinds.map((_, i) => i).filter((i) => i !== pnl);
  const ask: ChapterPose = {
    sheets: all((i) => {
      if (i === pnl) return { p: [0.12, 1.46, 1.0], r: [READ_TILT, -0.07, 0.015], curl: 0 };
      const k = fanned.indexOf(i);
      const a = (k - (fanned.length - 1) / 2) * 0.2;
      const pivot = [0, 0, 1.0];
      const reach = SHEET_H * 0.46;
      return {
        p: [pivot[0]! + Math.sin(a) * reach, STACK_Y + k * STEP * 1.4, pivot[2]! - Math.cos(a) * reach],
        r: [0, -a, 0],
        curl: 0.12,
      };
    }),
    cover: 1,
    lamp: 1,
    focus: [0.12, 1.4, 1.0],
  };

  // 02 Compare: two versions of the contract stand apart, the rest rest behind.
  const compare: ChapterPose = {
    sheets: all((i) => {
      if (i === contractA) return { p: [-1.18, 1.46, 0.62], r: [READ_TILT, 0.17, 0.02], curl: 0 };
      if (i === contractB) return { p: [1.18, 1.46, 0.62], r: [READ_TILT, -0.17, -0.02], curl: 0 };
      return resting(i, restOrder(i, [contractA, contractB]));
    }),
    cover: 1,
    lamp: 1,
    focus: [0, 1.4, 0.62],
  };

  // 03 Verify: the audited statement and the MD's letter face each other.
  const verify: ChapterPose = {
    sheets: all((i) => {
      if (i === pnl) return { p: [-1.16, 1.46, 0.58], r: [READ_TILT, 0.19, 0.01], curl: 0 };
      if (i === letter) return { p: [1.16, 1.52, 0.5], r: [READ_TILT, -0.19, -0.015], curl: 0 };
      return resting(i, restOrder(i, [pnl, letter]));
    }),
    cover: 1,
    lamp: 1,
    focus: [0, 1.45, 0.55],
  };

  // 04 Analyse / 05 Simulate: the P&L lies back so its numbers can stand up as bars.
  const analyse: ChapterPose = {
    sheets: all((i) => {
      if (i === pnl) return { p: [0, 0.42, 0.55], r: [0.42, 0, 0], curl: 0 };
      return resting(i, restOrder(i, [pnl]));
    }),
    cover: 1,
    lamp: 1,
    focus: [0, 0.6, 1.15],
  };
  const simulate: ChapterPose = {
    ...analyse,
    sheets: analyse.sheets.map((s, i) => (i === pnl ? { ...s, r: [0.42, -0.12, 0] as [number, number, number] } : s)),
  };

  // 06 Assess: everything reassembles into one neat paper, the new exam on top, facing the reader.
  const tilt = 0.95;
  const normal = [0, Math.cos(tilt), Math.sin(tilt)];
  const order = kinds.map((_, i) => i).filter((i) => i !== exam).concat(exam);
  const assess: ChapterPose = {
    sheets: all((i) => {
      const k = order.indexOf(i);
      return {
        p: [0, 1.32 + normal[1]! * k * STEP, 0.66 + normal[2]! * k * STEP],
        r: [tilt, 0, 0],
        curl: 0,
      };
    }),
    cover: 1,
    lamp: 1,
    focus: [0, 1.3, 0.7],
  };

  // 07 Begin: the folio closes and the lamp settles to a pool of light.
  const begin: ChapterPose = { ...closed, lamp: 0.42, focus: [0, 0, 0.35] };

  if (n === 0) return [closed];
  return [closed, ask, compare, verify, analyse, simulate, assess, begin];
}

/** Which sheet the camera's depth of field should hold sharp in each chapter (index into kinds). */
export function focusSheet(kinds: FolioSheetKind[], chapter: number): number {
  const by: Record<number, FolioSheetKind> = { 1: "pnl", 2: "contractB", 3: "letter", 4: "pnl", 5: "pnl", 6: "exam" };
  const kind = by[chapter];
  return kind ? kinds.indexOf(kind) : -1;
}
