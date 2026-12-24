// App router. /signin and /setup sit outside the household gate
// (a signed-in user without a household still needs /setup);
// /, /settings, and future plan/shop/import routes live inside both
// RequireAuth and RequireHousehold.

import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect } from "react";
import { useAuth } from "./lib/useAuth";
import { setAnalyticsUser, trackEvent } from "./lib/analytics";
import { Brand } from "./components/ui";
import { RequireAuth } from "./routes/RequireAuth";
import { RequireHousehold } from "./routes/RequireHousehold";
// SignIn is the only eager route — it's the logged-out landing and
// must paint instantly. Everything else is code-split so its JS isn't
// downloaded or parsed until navigated to, keeping the initial bundle
// (and Lighthouse's "unused JavaScript" on the logged-out audit) small.
// Home's chunk is precached by the service worker, so after the first
// visit it's effectively instant despite being lazy.
import { SignIn } from "./routes/SignIn";

const Home = lazy(() =>
  import("./routes/Home").then((m) => ({ default: m.Home })),
);
const HouseholdSetup = lazy(() =>
  import("./routes/HouseholdSetup").then((m) => ({ default: m.HouseholdSetup })),
);
const Settings = lazy(() =>
  import("./routes/Settings").then((m) => ({ default: m.Settings })),
);
const Import = lazy(() =>
  import("./routes/Import").then((m) => ({ default: m.Import })),
);
const AuthorizeConnector = lazy(() =>
  import("./routes/AuthorizeConnector").then((m) => ({ default: m.AuthorizeConnector })),
);
const Invite = lazy(() =>
  import("./routes/Invite").then((m) => ({ default: m.Invite })),
);

function RouteFallback() {
  return (
    <div
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--paper-100)",
      }}
    >
      <Brand variant="stacked" />
    </div>
  );
}

export function App() {
  const { user  } = useAuth();

  // Keep the GA4 user-id property tied to the signed-in user so the
  // analytics dashboard can stitch sessions across devices. Detach on
  // sign-out by passing null. setAnalyticsUser is silent when
  // analytics isn't configured, so this is a no-op in dev.
  useEffect(() => {
    setAnalyticsUser(user?.uid ?? null);
  }, [user?.uid]);

  return (
    <BrowserRouter>
      <PageViewTracker />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/signin" element={<SignIn />} />

          {/* Auth-only routes — no household required. */}
          <Route element={<RequireAuth />}>
            <Route path="/setup" element={<HouseholdSetup />} />
            {/* /invite and /import are intentionally outside
                RequireHousehold — a brand-new user may land here
                directly from an email or RecipeTracker push, before
                they've created any household of their own. /import
                trampolines through /setup if needed; /invite renders
                its own no-household-friendly UI. */}
            <Route path="/invite/:inviteId" element={<Invite />} />
            <Route path="/import" element={<Import />} />
            {/* Claude connector consent screen. */}
            <Route path="/oauth/authorize" element={<AuthorizeConnector />} />

            {/* Auth + household-required routes. */}
            <Route element={<RequireHousehold />}>
              <Route path="/" element={<Home />} />
              <Route path="/settings" element={<Settings />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

/**
 * Fires a `page_view` event each time the SPA route changes. GA4's
 * automatic page tracking only fires on full document loads, which an
 * SPA never does after the initial mount — without this, the entire
 * post-auth surface would register as one "page view" forever.
 *
 * We log `page_path` rather than `page_location` so the URL stays
 * scrubbed of query parameters that occasionally hold recipe ids
 * (e.g. ?chapter=entree is fine but we don't pretend ids are PII-free).
 */
function PageViewTracker() {
  const location = useLocation();
  useEffect(() => {
    // Normalize dynamic segments to their route templates so the
    // GA4 dashboard groups them sensibly (e.g. /recipes/abc and
    // /recipes/def both report as `/recipes/:id`). Without this we'd
    // see hundreds of distinct page paths and zero useful aggregates.
    trackEvent("page_view", {
      page_path: location.pathname,
      page_template: routeTemplate(location.pathname),
    });
  }, [location.pathname]);
  return null;
}

function routeTemplate(path: string): string {
  if (path === "/") return "/";
  if (path === "/setup") return "/setup";
  if (path === "/settings") return "/settings";
  if (path === "/import") return "/import";
  return path;
}