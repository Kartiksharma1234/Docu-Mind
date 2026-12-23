import { api, unwrap } from "@/lib/api/client";
import { useAuthStore } from "@/lib/auth-store";
import { queryClient } from "@/app/query-client";

/** Sign in with email + password; stores the session in memory. */
export async function signIn(email: string, password: string): Promise<void> {
  const session = unwrap(await api.POST("/api/v1/auth/login", { body: { email, password } }));
  useAuthStore.getState().setSession(session);
}

/** Create an account (which also signs in). */
export async function signUp(name: string, email: string, password: string): Promise<void> {
  const session = unwrap(await api.POST("/api/v1/auth/register", { body: { name, email, password } }));
  useAuthStore.getState().setSession(session);
}

/** Revoke the refresh cookie server-side, then forget everything cached locally. */
export async function signOut(): Promise<void> {
  try {
    await api.POST("/api/v1/auth/logout");
  } finally {
    useAuthStore.getState().clear();
    queryClient.clear();
  }
}
