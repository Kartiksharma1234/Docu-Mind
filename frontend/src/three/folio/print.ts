import * as THREE from "three";

/**
 * Printed content for the folio's sheets, drawn onto 2048px canvases with the project's own fonts.
 * Each sheet also returns *anchors*: where specific lines and figures sit on the page, in
 * normalised page coordinates (x, y from the top-left, 0 … 1), so 3D highlights, the contradiction
 * thread and the bars land exactly on the printed text.
 *
 * Every company, person and figure here is fictional.
 */

export type SheetKind = "pnl" | "letter" | "chart" | "contractA" | "contractB" | "exam" | "card";
export interface Anchor {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PrintedSheet {
  texture: THREE.CanvasTexture;
  anchors: Record<string, Anchor>;
}

export const PAGE_W = 2048;
export const PAGE_H = Math.round(2048 * 1.414);
/** Sheet size in world units (A4 proportion). */
export const SHEET_W = 2.1;
export const SHEET_H = 2.1 * 1.414;
export const SHEET_T = 0.012;

const M = 170; // page margin, px
const INK = "rgba(26, 23, 20, 0.92)";
const INK_SOFT = "rgba(82, 74, 64, 0.88)";
const RULE = "rgba(26, 23, 20, 0.55)";
const HAIR = "rgba(26, 23, 20, 0.16)";

import { ensurePrintFonts, fonts } from "./fonts";

export { ensurePrintFonts };

class Page {
  readonly ctx: CanvasRenderingContext2D;
  readonly canvas: HTMLCanvasElement;
  readonly anchors: Record<string, Anchor> = {};

  /** `scale` < 1 draws the same page into a smaller canvas (phones), keeping layout in page px. */
  constructor(tone = "#F1EADC", scale = 1) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = Math.round(PAGE_W * scale);
    this.canvas.height = Math.round(PAGE_H * scale);
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    ctx.scale(scale, scale);
    this.paper(tone);
  }

  private paper(tone: string) {
    const { ctx } = this;
    ctx.fillStyle = tone;
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    // Age the edges very slightly and add sparse fibres/flecks, so the sheet isn't a flat swatch.
    const edge = ctx.createRadialGradient(PAGE_W / 2, PAGE_H / 2, PAGE_W * 0.45, PAGE_W / 2, PAGE_H / 2, PAGE_H * 0.78);
    edge.addColorStop(0, "rgba(120, 96, 60, 0)");
    edge.addColorStop(1, "rgba(120, 96, 60, 0.10)");
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    const rand = mulberry32(PAGE_W + tone.length);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = `rgba(90, 72, 48, ${0.03 + rand() * 0.05})`;
      ctx.fillRect(rand() * PAGE_W, rand() * PAGE_H, 1 + rand() * 2.5, 1 + rand() * 2.5);
    }
  }

  text(str: string, x: number, y: number, font: string, opts: { color?: string; align?: CanvasTextAlign; tracking?: number; anchor?: string } = {}) {
    const { ctx } = this;
    ctx.font = font;
    ctx.fillStyle = opts.color ?? INK;
    ctx.textAlign = opts.align ?? "left";
    ctx.textBaseline = "alphabetic";
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${opts.tracking ?? 0}px`;
    ctx.fillText(str, x, y);
    const m = ctx.measureText(str);
    const w = m.width;
    const left = opts.align === "right" ? x - w : opts.align === "center" ? x - w / 2 : x;
    const ascent = m.actualBoundingBoxAscent || parseFloat(font.split("px")[0]!.split(" ").pop()!) * 0.75;
    const descent = m.actualBoundingBoxDescent || 0;
    if (opts.anchor) this.mark(opts.anchor, left, y - ascent, w, ascent + descent);
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px";
    return w;
  }

  /** Record a region (px) as a normalised anchor, padded a little so highlights breathe. */
  mark(name: string, x: number, y: number, w: number, h: number, pad = 10) {
    this.anchors[name] = {
      x: (x - pad) / PAGE_W,
      y: (y - pad) / PAGE_H,
      w: (w + pad * 2) / PAGE_W,
      h: (h + pad * 2) / PAGE_H,
    };
  }

  rule(y: number, color = RULE, width = 2, x0 = M, x1 = PAGE_W - M) {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  }

  /** Wrap a paragraph; words starting with a key of `markers` are recorded as anchors. */
  paragraph(str: string, x: number, y: number, maxW: number, lineH: number, font: string, markers: Record<string, string> = {}) {
    const { ctx } = this;
    ctx.font = font;
    const words = str.split(" ");
    let line: string[] = [];
    let cy = y;
    const flush = () => {
      let cx = x;
      for (const word of line) {
        ctx.font = font;
        const w = ctx.measureText(word).width;
        const key = Object.keys(markers).find((k) => word.startsWith(k));
        if (key) {
          const keyW = ctx.measureText(key).width;
          ctx.font = font;
          this.mark(markers[key]!, cx, cy - lineH * 0.62, keyW, lineH * 0.78, 12);
        }
        this.text(word, cx, cy, font, { color: INK });
        cx += w + ctx.measureText(" ").width;
      }
      line = [];
      cy += lineH;
    };
    for (const word of words) {
      const trial = [...line, word].join(" ").replace(/ /g, " ");
      ctx.font = font;
      if (line.length && ctx.measureText(trial).width > maxW) flush();
      line.push(word);
    }
    if (line.length) flush();
    return cy;
  }

  header(caption: string, title: string, sub?: string) {
    this.text(caption, M, 210, fonts.mono(30), { color: INK_SOFT, tracking: 5 });
    this.text(title, M, 350, fonts.serif(92), { color: INK });
    if (sub) this.text(sub, M, 425, fonts.sans(38), { color: INK_SOFT });
  }

  footer(page: string) {
    this.rule(PAGE_H - 200, HAIR, 2);
    this.text(page, PAGE_W - M, PAGE_H - 140, fonts.mono(28), { color: INK_SOFT, align: "right", tracking: 4 });
  }
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ the pages

export const PNL_ROWS: Array<{ label: string; note: string; fy25: string; fy24: string; bold?: boolean }> = [
  { label: "Revenue from operations", note: "21", fy25: "500.00", fy24: "471.20" },
  { label: "Other income", note: "22", fy25: "12.40", fy24: "10.85" },
  { label: "Total income", note: "", fy25: "512.40", fy24: "482.05", bold: true },
  { label: "Cost of materials consumed", note: "23", fy25: "301.85", fy24: "287.40" },
  { label: "Employee benefits expense", note: "24", fy25: "48.10", fy24: "44.62" },
  { label: "Finance costs", note: "25", fy25: "9.72", fy24: "11.05" },
  { label: "Depreciation and amortisation", note: "26", fy25: "18.30", fy24: "16.90" },
  { label: "Other expenses", note: "27", fy25: "61.25", fy24: "58.10" },
  { label: "Total expenses", note: "", fy25: "439.22", fy24: "418.07", bold: true },
  { label: "Profit before tax", note: "", fy25: "73.18", fy24: "63.98", bold: true },
  { label: "Tax expense", note: "28", fy25: "18.60", fy24: "16.12" },
  { label: "Profit for the year", note: "", fy25: "54.58", fy24: "47.86", bold: true },
];

function drawPnl(p: Page) {
  p.header("ARANYA FOODS LTD · ANNUAL REPORT FY2024–25 · P. 84", "Statement of Profit and Loss", "for the year ended 31 March 2025 · ₹ in crore");
  const cols = { note: 1150, fy25: 1590, fy24: PAGE_W - M };
  let y = 560;
  p.text("PARTICULARS", M, y, fonts.mono(28, 500), { color: INK_SOFT, tracking: 4 });
  p.text("NOTE", cols.note, y, fonts.mono(28, 500), { color: INK_SOFT, tracking: 4, align: "center" });
  p.text("FY 2024–25", cols.fy25, y, fonts.mono(28, 500), { color: INK_SOFT, tracking: 2, align: "right" });
  p.text("FY 2023–24", cols.fy24, y, fonts.mono(28, 500), { color: INK_SOFT, tracking: 2, align: "right" });
  p.rule(y + 30, RULE, 3);
  y += 112;
  PNL_ROWS.forEach((row, i) => {
    const font = fonts.sans(44, row.bold ? 600 : 400);
    p.text(row.label, M, y, font, { anchor: `row${i}` });
    if (row.note) p.text(row.note, cols.note, y, fonts.mono(40), { color: INK_SOFT, align: "center" });
    p.text(row.fy25, cols.fy25, y, fonts.mono(44, row.bold ? 500 : 400), { align: "right", anchor: `fy25_${i}` });
    p.text(row.fy24, cols.fy24, y, fonts.mono(44), { color: INK_SOFT, align: "right" });
    p.rule(y + 32, row.bold ? RULE : HAIR, row.bold ? 2 : 1.5);
    y += 96;
  });
  // A full-width anchor for the revenue row (label to figure) for the "Ask" highlight.
  const r = p.anchors.row0!;
  const v = p.anchors.fy25_0!;
  p.anchors.revenueRow = { x: r.x, y: Math.min(r.y, v.y), w: v.x + v.w - r.x, h: Math.max(r.h, v.h) };
  p.anchors.revenue = v;
  y += 30;
  p.paragraph(
    "The accompanying notes form an integral part of these financial statements. Figures for the previous year have been regrouped where necessary.",
    M, y, PAGE_W - 2 * M, 58, fonts.sans(36),
  );
  // The lower page is quiet: this is where the Analyse chapter stands its bars.
  p.mark("barField", M, y + 160, PAGE_W - 2 * M, PAGE_H - 420 - (y + 160), 0);
  p.text("For and on behalf of the Board of Directors", M, PAGE_H - 330, fonts.sans(34), { color: INK_SOFT });
  p.footer("84");
}

function drawLetter(p: Page) {
  p.header("ARANYA FOODS LTD · ANNUAL REPORT FY2024–25 · P. 3", "From the Managing Director");
  const font = fonts.sans(46);
  let y = 560;
  p.text("Dear Shareholders,", M, y, font);
  y += 110;
  const paras = [
    "This was the year our cold-chain investments began to pay for themselves. Volumes in the southern region grew faster than we planned for, and the new Hosur plant ran a full shift from the second quarter.",
    "I am pleased to report that revenue from operations crossed ₹550 crore for the first time, a milestone we set ourselves three years ago. Margins held despite a sharp rise in edible-oil prices, thanks to the procurement contracts we renegotiated last spring.",
    "We remain cautious about the year ahead. Input costs are still volatile, and we will keep capital spending focused on capacity we know we can fill.",
  ];
  for (const para of paras) {
    y = p.paragraph(para, M, y, PAGE_W - 2 * M, 76, font, { "₹550 crore": "claim" });
    y += 54;
  }
  y += 40;
  p.text("With warm regards,", M, y, font);
  p.text("Meera Raghunathan", M, y + 150, fonts.serifItalic(64), { color: INK });
  p.text("MANAGING DIRECTOR", M, y + 215, fonts.mono(28), { color: INK_SOFT, tracking: 5 });
  p.footer("3");
}

export const REVENUE_SERIES = [
  { year: "FY21", value: 362 },
  { year: "FY22", value: 401 },
  { year: "FY23", value: 446 },
  { year: "FY24", value: 471.2 },
  { year: "FY25", value: 500 },
];

function drawChart(p: Page) {
  p.header("ARANYA FOODS LTD · ANNUAL REPORT FY2024–25 · P. 12", "Five-year performance", "Revenue from operations · ₹ crore");
  const x0 = M + 90;
  const x1 = PAGE_W - M;
  const top = 600;
  const base = 1500;
  const max = 600;
  for (let v = 0; v <= max; v += 100) {
    const y = base - ((base - top) * v) / max;
    p.rule(y, v === 0 ? RULE : HAIR, v === 0 ? 3 : 1.5, x0, x1);
    p.text(String(v), x0 - 26, y + 12, fonts.mono(30), { color: INK_SOFT, align: "right" });
  }
  const slot = (x1 - x0) / REVENUE_SERIES.length;
  REVENUE_SERIES.forEach((d, i) => {
    const h = ((base - top) * d.value) / max;
    const bx = x0 + slot * i + slot * 0.24;
    const bw = slot * 0.52;
    p.ctx.fillStyle = i === REVENUE_SERIES.length - 1 ? "rgba(26,23,20,0.85)" : "rgba(26,23,20,0.32)";
    p.ctx.fillRect(bx, base - h, bw, h);
    p.text(d.value.toFixed(0), bx + bw / 2, base - h - 22, fonts.mono(34, 500), { align: "center" });
    p.text(d.year, bx + bw / 2, base + 60, fonts.mono(32), { color: INK_SOFT, align: "center" });
  });
  let y = 1720;
  p.text("Key ratios", M, y, fonts.serif(60));
  y += 90;
  const ratios: Array<[string, string, string]> = [
    ["Operating margin", "16.2%", "15.3%"],
    ["Net profit margin", "10.9%", "10.2%"],
    ["Return on equity", "14.8%", "13.9%"],
    ["Debt to equity", "0.31", "0.38"],
  ];
  for (const [k, a, b] of ratios) {
    p.text(k, M, y, fonts.sans(42));
    p.text(a, 1590, y, fonts.mono(42), { align: "right" });
    p.text(b, PAGE_W - M, y, fonts.mono(42), { color: INK_SOFT, align: "right" });
    p.rule(y + 30, HAIR, 1.5);
    y += 92;
  }
  p.footer("12");
}

type ClauseLine = { text: string; indent?: boolean; heading?: boolean; id?: string };

const CONTRACT_V3: ClauseLine[] = [
  { text: "7.  Fees and payment", heading: true },
  { text: "7.1  The Client shall pay all undisputed invoices within", id: "c71a" },
  { text: "thirty (30) days of receipt.", indent: true, id: "c71b" },
  { text: "7.2  Late payments bear interest at one per cent (1%)" },
  { text: "per month on the outstanding amount.", indent: true },
  { text: "7.3  The Provider may suspend the Services if any invoice", id: "c73a" },
  { text: "remains unpaid for sixty (60) days.", indent: true, id: "c73b" },
  { text: "7.4  Fees are fixed for the Initial Term and exclude GST." },
  { text: "8.  Liability", heading: true },
  { text: "8.1  Each party's aggregate liability under this Agreement" },
  { text: "shall not exceed the fees paid in the preceding", indent: true },
  { text: "six (6) months.", indent: true, id: "c81c" },
  { text: "8.2  Neither party is liable for indirect or consequential" },
  { text: "loss, including loss of profit.", indent: true },
];

const CONTRACT_V4: ClauseLine[] = [
  { text: "7.  Fees and payment", heading: true },
  { text: "7.1  The Client shall pay all undisputed invoices within", id: "c71a" },
  { text: "forty-five (45) days of receipt.", indent: true, id: "c71b" },
  { text: "7.2  Late payments bear interest at one per cent (1%)" },
  { text: "per month on the outstanding amount.", indent: true },
  { text: "7.3  Fees are fixed for the Initial Term and exclude GST." },
  { text: "8.  Liability", heading: true },
  { text: "8.1  Each party's aggregate liability under this Agreement" },
  { text: "shall not exceed the fees paid in the preceding", indent: true },
  { text: "twelve (12) months.", indent: true, id: "c81c" },
  { text: "8.2  Neither party is liable for indirect or consequential" },
  { text: "loss, including loss of profit.", indent: true },
];

function drawContract(p: Page, version: 3 | 4) {
  p.header(
    `KESTREL LOGISTICS PVT LTD · MASTER SERVICES AGREEMENT · VERSION ${version}`,
    "Master Services Agreement",
    version === 3 ? "Draft circulated 12 August 2026" : "Revised draft, 3 September 2026",
  );
  let y = 600;
  for (const line of version === 3 ? CONTRACT_V3 : CONTRACT_V4) {
    if (line.heading) {
      y += 40;
      p.text(line.text, M, y, fonts.serif(58));
      y += 100;
      continue;
    }
    const x = line.indent ? M + 104 : M;
    p.text(line.text, x, y, fonts.sans(44), line.id ? { anchor: line.id } : {});
    y += 82;
  }
  y += 70;
  p.paragraph(
    "This Agreement is governed by the laws of India. The courts at Bengaluru shall have exclusive jurisdiction over any dispute arising from it.",
    M, y, PAGE_W - 2 * M, 66, fonts.sans(40),
  );
  p.footer(version === 3 ? "v3 · 6" : "v4 · 6");
}

function drawExam(p: Page) {
  p.text("DOCUMIND · ASSESSMENT", M, 210, fonts.mono(30), { color: INK_SOFT, tracking: 5 });
  p.text("Financial Statements", M, 350, fonts.serif(92));
  p.text("Paper I · Time: 90 minutes · Maximum marks: 25", M, 425, fonts.sans(38), { color: INK_SOFT });
  p.rule(480, RULE, 3);
  p.paragraph(
    "Answer all questions. Cite the page for every figure you use. Marks are shown in brackets.",
    M, 560, PAGE_W - 2 * M, 60, fonts.serifItalic(42),
  );
  const qs: Array<[string, number]> = [
    ["From the Statement of Profit and Loss on p. 84, compute the operating margin for FY 2024–25.", 4],
    ["The MD's letter reports revenue of ₹550 crore. Reconcile this with the audited figure and explain the gap.", 6],
    ["Clause 7.1 changed between Version 3 and Version 4 of the Kestrel agreement. State the change and its effect on working capital.", 5],
    ["Using the five-year chart on p. 12, calculate the compound annual growth rate of revenue.", 5],
    ["Why must every reported number be traced to its source page? Answer in no more than 80 words.", 5],
  ];
  let y = 760;
  qs.forEach(([q, marks], i) => {
    p.text(`${i + 1}.`, M, y, fonts.mono(44, 500));
    p.text(`[${marks}]`, PAGE_W - M, y, fonts.mono(40), { color: INK_SOFT, align: "right" });
    y = p.paragraph(q, M + 90, y, PAGE_W - 2 * M - 250, 66, fonts.sans(44));
    for (let k = 0; k < 2; k++) {
      y += 30;
      p.rule(y, HAIR, 1.5, M + 90, PAGE_W - M);
      y += 40;
    }
    y += 60;
  });
  p.footer("1 of 2");
}

/** The login page's reader's card: the email being typed is printed live onto the sheet. */
export function drawCard(p: Page, email: string, caretIndex: number) {
  p.text("DOCUMIND · READER'S CARD", M, 210, fonts.mono(30), { color: INK_SOFT, tracking: 5 });
  p.text("Admission to the reading room", M, 350, fonts.serif(84));
  p.rule(430, RULE, 3);
  p.text("READER", M, 600, fonts.mono(30, 500), { color: INK_SOFT, tracking: 5 });
  const lineY = 760;
  const shown = email || "";
  const font = fonts.mono(60);
  p.text(shown, M, lineY, font, { color: INK });
  p.ctx.font = font;
  const caretX = M + p.ctx.measureText(shown.slice(0, Math.max(0, Math.min(caretIndex, shown.length)))).width;
  p.mark("caret", caretX, lineY - 60, 4, 76, 0);
  p.rule(lineY + 34, RULE, 2);
  const rows: Array<[string, string]> = [
    ["Shelf", "My Archive"],
    ["Admitted", new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(new Date())],
    ["Reading lamp", "Brass, No. 4"],
  ];
  let y = 980;
  for (const [k, v] of rows) {
    p.text(k.toUpperCase(), M, y, fonts.mono(30, 500), { color: INK_SOFT, tracking: 5 });
    p.text(v, M + 520, y, fonts.sans(46));
    p.rule(y + 30, HAIR, 1.5);
    y += 120;
  }
  p.paragraph(
    "This card admits its holder to the archive. Every figure read here can be traced back to the page it came from.",
    M, y + 80, PAGE_W - 2 * M, 64, fonts.serifItalic(44),
  );
  p.footer("No. 0001");
}

const painters: Record<Exclude<SheetKind, "card">, (p: Page) => void> = {
  pnl: drawPnl,
  letter: drawLetter,
  chart: drawChart,
  contractA: (p) => drawContract(p, 3),
  contractB: (p) => drawContract(p, 4),
  exam: drawExam,
};

const cache = new Map<string, PrintedSheet>();

/** Print resolution for this device: 2048px pages on desktop, 1024px on phones. */
export function printScale(): number {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches ? 0.5 : 1;
}

function toTexture(canvas: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

/** A printed sheet (cached). Call after `ensurePrintFonts()`. */
export function printedSheet(kind: Exclude<SheetKind, "card">, anisotropy = 8, scale = printScale()): PrintedSheet {
  const key = `${kind}@${scale}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const page = new Page(kind === "exam" ? "#F4EFE4" : "#F1EADC", scale);
  painters[kind](page);
  const sheet = { texture: toTexture(page.canvas, anisotropy), anchors: page.anchors };
  cache.set(key, sheet);
  return sheet;
}

/** A live reader's card that can be redrawn as the user types. */
export function liveCard(anisotropy = 8) {
  const page = new Page("#F3EDE1");
  drawCard(page, "", 0);
  const texture = toTexture(page.canvas, anisotropy);
  return {
    texture,
    anchors: page.anchors,
    redraw(email: string, caret: number) {
      const fresh = new Page("#F3EDE1");
      drawCard(fresh, email, caret);
      page.ctx.drawImage(fresh.canvas, 0, 0);
      Object.assign(page.anchors, fresh.anchors);
      texture.needsUpdate = true;
      return page.anchors.caret!;
    },
  };
}

let fibre: THREE.CanvasTexture | null = null;
/** A tileable fibre normal map, generated once (no download): short random fibres → height → normals. */
export function fibreNormalMap(): THREE.CanvasTexture {
  if (fibre) return fibre;
  const S = 512;
  const h = document.createElement("canvas");
  h.width = h.height = S;
  const hc = h.getContext("2d")!;
  hc.fillStyle = "#808080";
  hc.fillRect(0, 0, S, S);
  const rand = mulberry32(7);
  for (let i = 0; i < 2600; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const a = rand() * Math.PI;
    const len = 4 + rand() * 18;
    hc.strokeStyle = `rgba(${rand() > 0.5 ? 255 : 0},${rand() > 0.5 ? 255 : 0},${rand() > 0.5 ? 255 : 0},${0.05 + rand() * 0.08})`;
    hc.lineWidth = 0.6 + rand() * 1.2;
    for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]] as const) {
      hc.beginPath();
      hc.moveTo(x + ox, y + oy);
      hc.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
      hc.stroke();
    }
  }
  const src = hc.getImageData(0, 0, S, S).data;
  const height = (x: number, y: number) => src[(((y + S) % S) * S + ((x + S) % S)) * 4]! / 255;
  const n = document.createElement("canvas");
  n.width = n.height = S;
  const nc = n.getContext("2d")!;
  const out = nc.createImageData(S, S);
  const strength = 2.2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (height(x + 1, y) - height(x - 1, y)) * strength;
      const dy = (height(x, y + 1) - height(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      out.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      out.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      out.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  nc.putImageData(out, 0, 0);
  fibre = new THREE.CanvasTexture(n);
  fibre.wrapS = fibre.wrapT = THREE.RepeatWrapping;
  fibre.repeat.set(3, 4);
  return fibre;
}

const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Paint every sheet (and the fibre map) ahead of time, one per task, so no single task blocks the
 * page for long. Called while the preloader is up; `onStep` reports progress 0 … 1.
 */
export async function prepareSheets(kinds: Exclude<SheetKind, "card">[], onStep?: (done: number) => void): Promise<void> {
  await ensurePrintFonts();
  await yieldToMain();
  fibreNormalMap();
  for (let i = 0; i < kinds.length; i++) {
    await yieldToMain();
    printedSheet(kinds[i]!);
    onStep?.((i + 1) / kinds.length);
  }
}
