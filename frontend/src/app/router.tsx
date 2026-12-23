import { lazy } from "react";
import { createBrowserRouter, type RouteObject } from "react-router-dom";
import { GuestOnly, RequireAuth } from "@/features/auth/guards";
import { LandingPage } from "@/pages/LandingPage";
import { RootLayout } from "./RootLayout";

// The landing page ships in the first bundle; every other screen loads when it's visited.
const AppShell = lazy(() => import("@/features/shell/AppShell").then((m) => ({ default: m.AppShell })));
const LibraryPage = lazy(() => import("@/pages/LibraryPage").then((m) => ({ default: m.LibraryPage })));
const LoginPage = lazy(() => import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import("@/pages/RegisterPage").then((m) => ({ default: m.RegisterPage })));
const DocumentPage = lazy(() => import("@/pages/DocumentPage").then((m) => ({ default: m.DocumentPage })));
const AskPage = lazy(() => import("@/pages/AskPage").then((m) => ({ default: m.AskPage })));
const VerifyPage = lazy(() => import("@/pages/VerifyPage").then((m) => ({ default: m.VerifyPage })));
const AnalysePage = lazy(() => import("@/pages/AnalysePage").then((m) => ({ default: m.AnalysePage })));
const ComparePage = lazy(() => import("@/pages/ComparePage").then((m) => ({ default: m.ComparePage })));
const SimulatePage = lazy(() => import("@/pages/SimulatePage").then((m) => ({ default: m.SimulatePage })));
const BriefPage = lazy(() => import("@/pages/BriefPage").then((m) => ({ default: m.BriefPage })));
const ShieldPage = lazy(() => import("@/pages/ShieldPage").then((m) => ({ default: m.ShieldPage })));
const GraphPage = lazy(() => import("@/pages/GraphPage").then((m) => ({ default: m.GraphPage })));
const AgentPage = lazy(() => import("@/pages/AgentPage").then((m) => ({ default: m.AgentPage })));
const AssessPage = lazy(() => import("@/pages/AssessPage").then((m) => ({ default: m.AssessPage })));
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage").then((m) => ({ default: m.NotFoundPage })));

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
  { path: "/", element: <LandingPage /> },
  {
    element: <GuestOnly />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/register", element: <RegisterPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: "/library", element: <LibraryPage /> },
          { path: "/library/:documentId", element: <DocumentPage /> },
          { path: "/ask", element: <AskPage /> },
          { path: "/verify", element: <VerifyPage /> },
          { path: "/analyse", element: <AnalysePage /> },
          { path: "/compare", element: <ComparePage /> },
          { path: "/simulate", element: <SimulatePage /> },
          { path: "/brief", element: <BriefPage /> },
          { path: "/assess", element: <AssessPage /> },
          { path: "/agent", element: <AgentPage /> },
          { path: "/graph", element: <GraphPage /> },
          { path: "/shield", element: <ShieldPage /> },
        ],
      },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export const routerFuture = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;

/** Created when the app mounts (not at import), so it reads the URL the page actually opened on. */
export const createAppRouter = () => createBrowserRouter(routes, { future: routerFuture });
