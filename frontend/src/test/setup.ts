import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => cleanup());

// Lazy routes plus page-turn transitions can take over the 1 s default to mount when the suite runs
// in parallel on a busy machine; findBy* waits up to 5 s (it still returns as soon as the text appears).
configure({ asyncUtilTimeout: 5000 });

// React Router builds a Node (undici) Request with jsdom's AbortSignal, which undici rejects.
// Test-environment only: drop the signal (jsdom's AbortSignal is the only one reachable here).
const NodeRequest = globalThis.Request;
class TestRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    if (init?.signal) {
      const { signal: _ignored, ...rest } = init;
      super(input, rest);
    } else {
      super(input, init);
    }
  }
}
globalThis.Request = TestRequest;

// jsdom lacks matchMedia (used by framer-motion's reduced-motion hook).
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom has no ResizeObserver (the landing stage measures itself with one).
if (!("ResizeObserver" in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
