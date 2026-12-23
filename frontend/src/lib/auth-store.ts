import { create } from "zustand";
import type { Session, User } from "./api/types";
import { safeStorage } from "./storage";

/**
 * A non-secret hint that this browser held a session, so first load only calls /auth/refresh
 * when there is plausibly a refresh cookie to exchange (avoids a guaranteed 401 for new visitors).
 */
export const SESSION_HINT_KEY = "documind.session";

type AuthStatus = "unknown" | "authenticated" | "anonymous";

interface AuthState {
  status: AuthStatus;
  accessToken: string | null;
  user: User | null;
  setSession: (session: Session) => void;
  /** Sign-in disabled: act as the API's local user, with no token at all. */
  setLocalUser: (user: User) => void;
  clear: () => void;
}

/** In-memory session. The refresh token lives only in an httpOnly cookie the page can't read. */
export const useAuthStore = create<AuthState>((set) => ({
  status: "unknown",
  accessToken: null,
  user: null,
  setSession: (session) => {
    safeStorage.set(SESSION_HINT_KEY, "1");
    set({ status: "authenticated", accessToken: session.access_token, user: session.user });
  },
  setLocalUser: (user) => set({ status: "authenticated", accessToken: null, user }),
  clear: () => {
    safeStorage.remove(SESSION_HINT_KEY);
    set({ status: "anonymous", accessToken: null, user: null });
  },
}));
