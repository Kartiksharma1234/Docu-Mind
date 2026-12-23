import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { vi } from "vitest";
import { Providers } from "@/app/App";
import { queryClient } from "@/app/query-client";
import { routerFuture, routes } from "@/app/router";
import { useAuthStore } from "@/lib/auth-store";
import type { Session } from "@/lib/api/types";

export const sampleUser = {
  id: "7d1c3a6e-0f6b-4d7e-9a43-2b2f1e0c9a11",
  email: "ada@example.com",
  name: "Ada Lovelace",
  created_at: "2026-11-16T10:00:00Z",
};

export const sampleSession: Session = {
  access_token: "access-1",
  token_type: "bearer",
  expires_in: 900,
  user: sampleUser,
};

type Handler = (req: Request) => Response | Promise<Response>;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Route fetch calls to `handlers` keyed by "METHOD /path". Unmatched calls fail the test loudly. */
export function mockApi(handlers: Record<string, Handler>) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const isRequest = typeof input === "object" && "url" in input && "headers" in input;
    const req = isRequest ? (input as Request) : new Request(new URL(String(input), window.location.origin), init);
    calls.push(req);
    const key = `${req.method} ${new URL(req.url).pathname}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`Unexpected request: ${key}`);
    return handler(req);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

export function signedIn(session: Session = sampleSession) {
  useAuthStore.getState().setSession(session);
}

export function signedOut() {
  useAuthStore.getState().clear();
}

export function renderRoute(path: string) {
  queryClient.clear();
  const router = createMemoryRouter(routes, { initialEntries: [path], future: routerFuture });
  const view = render(
    <Providers>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </Providers>,
  );
  return { router, ...view };
}
