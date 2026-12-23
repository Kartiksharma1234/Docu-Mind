/**
 * Font faces used by the printed sheets. Kept free of three.js so the HTML layer can preload the
 * fonts without pulling the 3D bundle into the first paint.
 */
export const fonts = {
  mono: (px: number, w = 400) => `${w} ${px}px "IBM Plex Mono", monospace`,
  sans: (px: number, w = 400) => `${w} ${px}px "IBM Plex Sans", sans-serif`,
  serif: (px: number, w = 400) => `${w} ${px}px "Fraunces Variable", Georgia, serif`,
  serifItalic: (px: number, w = 400) => `italic ${w} ${px}px "Fraunces Variable", Georgia, serif`,
};

let fontsReady: Promise<void> | null = null;
/** Wait for every face the printer uses, so the first texture is never drawn in a fallback font. */
export function ensurePrintFonts(): Promise<void> {
  // Environments without the CSS Font Loading API (old browsers, test DOMs) just draw with what's there.
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  fontsReady ??= Promise.all(
    [
      fonts.mono(40),
      fonts.mono(40, 500),
      fonts.sans(40),
      fonts.sans(40, 600),
      fonts.serif(40),
      fonts.serifItalic(40),
    ].map((f) => document.fonts.load(f, "₹0aA")),
  ).then(() => undefined);
  return fontsReady;
}

