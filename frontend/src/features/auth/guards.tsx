import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AUTH_DISABLED } from "@/lib/auth-mode";
import { useAuthStore } from "@/lib/auth-store";
import { CatalogueLabel } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Wordmark } from "@/components/ui/Wordmark";

/**
 * A redirect that does nothing when we're already there. During a page turn the outgoing page stays
 * mounted while it animates away; a plain <Navigate> inside it would fire again on the new URL and
 * loop. This guard makes the redirect idempotent.
 */
function Redirect({ to, state }: { to: string; state?: unknown }) {
  const location = useLocation();
  if (location.pathname === to) return null;
  return <Navigate to={to} replace state={state} />;
}

/** Shown while the refresh cookie is being exchanged on first load. */
export function SessionSplash() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6" aria-busy>
      <Wordmark size="lg" />
      <Skeleton className="h-px w-40" />
      <span className="sr-only">Restoring your session</span>
    </div>
  );
}

/** Sign-in is off but the API didn't hand over the local user: explain instead of showing a login form. */
function LocalModeUnavailable() {
  return (
    <div role="alert" className="relative z-10 flex min-h-screen items-center px-6 sm:px-16">
      <div className="max-w-xl">
        <CatalogueLabel>Local mode · sign-in off</CatalogueLabel>
        <h1 className="mt-4 text-3xl text-paper-100 sm:text-4xl">The archive didn't open.</h1>
        <p className="mt-4 text-paper-300">
          Sign-in is switched off here, but the API didn't answer as the local user. Check that the API is running
          and that <code className="figures text-lamp-300">AUTH_DISABLED=true</code> is set in <code className="figures text-lamp-300">.env</code>.
        </p>
      </div>
    </div>
  );
}

/** Gate for signed-in routes. */
export function RequireAuth() {
  const status = useAuthStore((s) => s.status);
  const location = useLocation();
  if (status === "unknown") return <SessionSplash />;
  if (status === "anonymous") {
    if (AUTH_DISABLED) return <LocalModeUnavailable />;
    return <Redirect to="/login" state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}

/** Gate for login/register: signed-in users go straight to the archive. */
export function GuestOnly() {
  const status = useAuthStore((s) => s.status);
  if (AUTH_DISABLED) return <Redirect to="/library" />;
  if (status === "unknown") return <SessionSplash />;
  if (status === "authenticated") return <Redirect to="/library" />;
  return <Outlet />;
}
