import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/lib/auth-store";
import { json, mockApi, renderRoute, sampleUser } from "@/test/utils";

vi.mock("@/lib/auth-mode", () => ({ AUTH_DISABLED: true }));

const workspace = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 0 };
const localUser = { ...sampleUser, name: "Hiten", email: "local@documind.dev" };

describe("Sign-in disabled (local mode)", () => {
  beforeEach(() => useAuthStore.setState({ status: "unknown", accessToken: null, user: null }));

  it("opens straight into the archive as the local user, with no token and no sign-out", async () => {
    window.history.pushState({}, "", "/library");
    const { App } = await import("@/app/App");
    const { calls } = mockApi({
      "GET /api/v1/auth/me": () => json(localUser),
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () => json({ items: [] }),
    });
    render(<App />);
    expect(await screen.findByText("The archive is empty.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Local mode · sign-in off").length).toBeGreaterThan(0);
    expect(calls.every((c) => !c.headers.get("Authorization"))).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/auth/refresh"))).toBe(false);
  });

  it("redirects the login page to the archive", async () => {
    useAuthStore.getState().setLocalUser(localUser);
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () => json({ items: [] }),
    });
    const { router } = renderRoute("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/library"));
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("explains instead of showing a login form when the API isn't in local mode", async () => {
    window.history.pushState({}, "", "/library");
    const { App } = await import("@/app/App");
    mockApi({
      "GET /api/v1/auth/me": () => json({ error: { code: "unauthenticated", message: "Authentication required.", details: null } }, 401),
    });
    render(<App />);
    expect(await screen.findByText("The archive didn't open.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });
});
