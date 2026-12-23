import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAuthStore } from "@/lib/auth-store";
import { json, mockApi, renderRoute, sampleSession, signedIn, signedOut } from "@/test/utils";

const workspace = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 0 };

describe("Login", () => {
  beforeEach(() => signedOut());

  it("validates locally before calling the API", async () => {
    const { fetchMock } = mockApi({});
    renderRoute("/login");
    await screen.findByLabelText("Email");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Your email, please.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's message on bad credentials", async () => {
    mockApi({
      "POST /api/v1/auth/login": () =>
        json({ error: { code: "invalid_credentials", message: "Email or password is incorrect.", details: null } }, 401),
    });
    renderRoute("/login");
    await screen.findByLabelText("Email");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Email or password is incorrect.")).toBeInTheDocument();
    expect(useAuthStore.getState().status).toBe("anonymous");
  });

  it("signs in and lands on an empty archive", async () => {
    const { calls } = mockApi({
      "POST /api/v1/auth/login": () => json(sampleSession),
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () => json({ items: [] }),
    });
    const { router } = renderRoute("/login");
    await screen.findByLabelText("Email");
    await screen.findByLabelText("Email");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    // A lazy route plus the page-turn transition: allow more than the 1 s default under a parallel run.
    expect(await screen.findByText("The archive is empty.", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/library");
    const docsCall = calls.find((c) => c.url.endsWith("/documents"));
    expect(docsCall?.headers.get("Authorization")).toBe("Bearer access-1");
  });
});

describe("Register", () => {
  beforeEach(() => signedOut());

  it("maps 409 conflicts to a visible message", async () => {
    mockApi({
      "POST /api/v1/auth/register": () =>
        json({ error: { code: "email_taken", message: "An account with this email already exists.", details: null } }, 409),
    });
    renderRoute("/register");
    await screen.findByLabelText("Email");
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await userEvent.click(screen.getByRole("button", { name: "Open my archive" }));
    expect(await screen.findByText("An account with this email already exists.")).toBeInTheDocument();
  });

  it("rejects a short password without a request", async () => {
    const { fetchMock } = mockApi({});
    renderRoute("/register");
    await screen.findByLabelText("Email");
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Open my archive" }));
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("At least 8 characters.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Guards and library", () => {
  it("sends anonymous visitors to login", async () => {
    signedOut();
    mockApi({});
    const { router } = renderRoute("/library");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("lists catalogued documents with status stamps", async () => {
    signedIn();
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [{ ...workspace, document_count: 1 }] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () =>
        json({
          items: [
            {
              id: "a1", workspace_id: workspace.id, filename: "Vendor_Quote_Kestrel_Logistics.pdf", pages: 6,
              status: "processing", progress: 45, doc_type_guess: "vendor quote", error: null,
              created_at: "2026-11-16T10:00:00Z",
            },
          ],
        }),
    });
    renderRoute("/library");
    expect(await screen.findByText("Vendor_Quote_Kestrel_Logistics.pdf")).toBeInTheDocument();
    expect(screen.getAllByText("Reading 45%").length).toBeGreaterThan(0);
    expect(screen.queryByText("The archive is empty.")).not.toBeInTheDocument();
  });

  it("refreshes an expired access token once and retries", async () => {
    signedIn({ ...sampleSession, access_token: "stale" });
    let workspaceCalls = 0;
    mockApi({
      "GET /api/v1/workspaces": (req) => {
        workspaceCalls += 1;
        return req.headers.get("Authorization") === "Bearer fresh"
          ? json({ items: [workspace] })
          : json({ error: { code: "token_expired", message: "Session expired.", details: null } }, 401);
      },
      "POST /api/v1/auth/refresh": () => json({ ...sampleSession, access_token: "fresh" }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () => json({ items: [] }),
    });
    renderRoute("/library");
    expect(await screen.findByText("The archive is empty.")).toBeInTheDocument();
    expect(workspaceCalls).toBe(2);
    expect(useAuthStore.getState().accessToken).toBe("fresh");
  });

  it("signs out when the refresh cookie is no longer valid", async () => {
    signedIn({ ...sampleSession, access_token: "stale" });
    mockApi({
      "GET /api/v1/workspaces": () =>
        json({ error: { code: "token_expired", message: "Session expired.", details: null } }, 401),
      "POST /api/v1/auth/refresh": () =>
        json({ error: { code: "unauthenticated", message: "No active session.", details: null } }, 401),
    });
    const { router } = renderRoute("/library");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });
});

describe("Session bootstrap", () => {
  it("skips the refresh call for a browser that never signed in", async () => {
    window.history.pushState({}, "", "/library");
    const { App } = await import("@/app/App");
    const { render } = await import("@testing-library/react");
    window.localStorage.clear();
    useAuthStore.setState({ status: "unknown", accessToken: null, user: null });
    const { fetchMock } = mockApi({});
    render(<App />);
    await waitFor(() => expect(useAuthStore.getState().status).toBe("anonymous"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("restores a session from the refresh cookie when the hint is present", async () => {
    window.history.pushState({}, "", "/library");
    const { App } = await import("@/app/App");
    const { render } = await import("@testing-library/react");
    window.localStorage.setItem("documind.session", "1");
    useAuthStore.setState({ status: "unknown", accessToken: null, user: null });
    mockApi({
      "POST /api/v1/auth/refresh": () => json(sampleSession),
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () => json({ items: [] }),
    });
    render(<App />);
    await waitFor(() => expect(useAuthStore.getState().status).toBe("authenticated"));
  });
});
