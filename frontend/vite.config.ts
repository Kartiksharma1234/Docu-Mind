/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

const apiTarget = process.env.VITE_API_PROXY ?? "http://localhost:8000";
const proxy = {
  "/api": { target: apiTarget, changeOrigin: false },
  "/health": { target: apiTarget },
  "/ready": { target: apiTarget },
};

/** The production security headers (nginx's snippet), so `vite preview` tests the real CSP. */
function securityHeaders(): Record<string, string> {
  const conf = readFileSync(fileURLToPath(new URL("./security-headers.conf", import.meta.url)), "utf8");
  const headers: Record<string, string> = {};
  for (const m of conf.matchAll(/^add_header\s+(\S+)\s+"([^"]*)"/gm)) headers[m[1]] = m[2];
  return headers;
}

export default defineConfig({
  plugins: [react()],
  envDir: "..",
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy, headers: securityHeaders() },
  test: {
    environment: "jsdom",
    env: { VITE_AUTH_DISABLED: "false" },
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    restoreMocks: true,
  },
});
