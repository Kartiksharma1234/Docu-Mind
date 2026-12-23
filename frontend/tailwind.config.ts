import type { Config } from "tailwindcss";

/**
 * Lamplight Archive design tokens.
 * `colors` is *replaced*, not extended — Tailwind's default palette is intentionally unavailable.
 */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    colors: {
      transparent: "transparent",
      current: "currentColor",
      ink: {
        950: "#12100E",
        900: "#1A1714",
        800: "#24201C",
        700: "#3A342D",
        600: "#524A40",
      },
      paper: {
        100: "#EFE8DA",
        300: "#CFC5B3",
        500: "#9A9080",
      },
      lamp: {
        300: "#F6BD6B",
        400: "#F2A541",
        500: "#D98B2B",
      },
      signal: { 400: "#E5654D", 500: "#D9452B" },
      moss: { 400: "#94B072", 500: "#7D9A5B" },
      ledger: { 400: "#6F8FA6" },
    },
    fontFamily: {
      display: ['"Fraunces Variable"', "Georgia", "serif"],
      sans: ['"IBM Plex Sans"', "system-ui", "sans-serif"],
      mono: ['"IBM Plex Mono"', "ui-monospace", "monospace"],
    },
    fontSize: {
      "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.14em" }],
      xs: ["0.75rem", { lineHeight: "1.125rem" }],
      sm: ["0.875rem", { lineHeight: "1.375rem" }],
      base: ["1rem", { lineHeight: "1.625rem" }],
      lg: ["1.1875rem", { lineHeight: "1.75rem" }],
      xl: ["1.5rem", { lineHeight: "2rem" }],
      "2xl": ["2rem", { lineHeight: "2.375rem", letterSpacing: "-0.01em" }],
      "3xl": ["2.75rem", { lineHeight: "1.05", letterSpacing: "-0.02em" }],
      "4xl": ["3.75rem", { lineHeight: "1", letterSpacing: "-0.025em" }],
      "5xl": ["5.25rem", { lineHeight: "0.95", letterSpacing: "-0.03em" }],
    },
    borderRadius: {
      none: "0",
      hair: "2px",
      DEFAULT: "6px",
      full: "9999px",
    },
    extend: {
      transitionTimingFunction: {
        archive: "cubic-bezier(0.22, 0.61, 0.36, 1)",
        settle: "cubic-bezier(0.16, 1, 0.3, 1)",
      },
      keyframes: {
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
      },
      animation: {
        shimmer: "shimmer 2.4s cubic-bezier(0.22, 0.61, 0.36, 1) infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
