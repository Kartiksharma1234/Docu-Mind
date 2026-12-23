import createClient from "openapi-fetch";
import type { paths } from "./schema";
import type { Session } from "./types";
import { useAuthStore } from "../auth-store";
import { AUTH_DISABLED } from "../auth-mode";

/** Error raised for any non-2xx response, carrying the API's `{error: {code, message, details}}`. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const AUTH_PREFIX = "/api/v1/auth/";
let inflightRefresh: Promise<boolean> | null = null;

/** Exchange the refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshSession(): Promise<boolean> {
  inflightRefresh ??= (async () => {
    try {
      const res = await fetch(`${AUTH_PREFIX}refresh`, { method: "POST", credentials: "same-origin" });
      if (!res.ok) {
        useAuthStore.getState().clear();
        return false;
      }
      useAuthStore.getState().setSession((await res.json()) as Session);
      return true;
    } catch {
      useAuthStore.getState().clear();
      return false;
    } finally {
      inflightRefresh = null;
    }
  })();
  return inflightRefresh;
}

function withAuth(request: Request): Request {
  const token = useAuthStore.getState().accessToken;
  if (token) request.headers.set("Authorization", `Bearer ${token}`);
  return request;
}

/** fetch that attaches the bearer token and transparently retries once after a refresh on 401. */
async function authFetch(input: Request): Promise<Response> {
  const retry = input.clone();
  const response = await fetch(withAuth(input));
  const isAuthRoute = new URL(input.url).pathname.startsWith(AUTH_PREFIX);
  if (response.status !== 401 || isAuthRoute || AUTH_DISABLED) return response;
  if (!(await refreshSession())) return response;
  return fetch(withAuth(retry));
}

export const api = createClient<paths>({
  baseUrl: typeof window === "undefined" ? "" : window.location.origin,
  fetch: authFetch,
  credentials: "same-origin",
});

/** Sign-in disabled: ask the API who the local user is. */
export async function loadLocalUser(): Promise<boolean> {
  try {
    const res = await fetch(`${AUTH_PREFIX}me`, { credentials: "same-origin" });
    if (!res.ok) throw new Error(String(res.status));
    useAuthStore.getState().setLocalUser((await res.json()) as Session["user"]);
    return true;
  } catch {
    useAuthStore.getState().clear();
    return false;
  }
}

/** Authenticated fetch for things openapi-fetch doesn't model well (multipart uploads, binary images). */
export function authedFetch(path: string, init?: RequestInit): Promise<Response> {
  return authFetch(new Request(new URL(path, window.location.origin), { credentials: "same-origin", ...init }));
}

/** Turn a non-2xx response into the same typed `ApiError` the generated client raises. */
export async function raiseForStatus(res: Response): Promise<Response> {
  if (res.ok) return res;
  let body: { error?: { code?: string; message?: string; details?: unknown } } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* not JSON */
  }
  throw new ApiError(
    body.error?.message ?? "The archive didn't answer. Try again in a moment.",
    body.error?.code ?? "network_error",
    res.status,
    body.error?.details ?? null,
  );
}

/** Narrow an openapi-fetch result to its data, or throw a typed `ApiError`. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.data !== undefined && result.response.ok) return result.data;
  const body = (result.error ?? {}) as { error?: { code?: string; message?: string; details?: unknown } };
  throw new ApiError(
    body.error?.message ?? "The archive didn't answer. Try again in a moment.",
    body.error?.code ?? "network_error",
    result.response.status,
    body.error?.details ?? null,
  );
}
