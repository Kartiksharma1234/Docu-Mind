import { useEffect, useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { RouterProvider } from "react-router-dom";
import { loadLocalUser, refreshSession } from "@/lib/api/client";
import { AUTH_DISABLED } from "@/lib/auth-mode";
import { SESSION_HINT_KEY, useAuthStore } from "@/lib/auth-store";
import { safeStorage } from "@/lib/storage";
import { Lamplight } from "@/components/ui/Lamplight";
import { Toaster } from "@/components/ui/Toast";
import { queryClient } from "./query-client";
import { createAppRouter } from "./router";

/** Restore a session from the refresh cookie once, on first load. */
function useSessionBootstrap() {
  useEffect(() => {
    const auth = useAuthStore.getState();
    if (auth.status !== "unknown") return;
    if (AUTH_DISABLED) {
      void loadLocalUser();
      return;
    }
    if (safeStorage.get(SESSION_HINT_KEY)) void refreshSession();
    else auth.clear();
  }, []);
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <div className="grain relative min-h-screen">
          <Lamplight />
          {children}
          <Toaster />
        </div>
      </MotionConfig>
    </QueryClientProvider>
  );
}

export function App() {
  useSessionBootstrap();
  const [router] = useState(createAppRouter);
  return (
    <Providers>
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </Providers>
  );
}
