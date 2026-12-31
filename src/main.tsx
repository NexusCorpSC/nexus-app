import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "@/App";
import ErrorBoundary from "@/components/error-boundary";
import { getCurrentWindow } from "@tauri-apps/api/window";
import ThemeRoot, { markWindowKind } from "@/components/theme/theme-root";
import { AuthProvider } from "@/auth/auth-context";
import { I18nProvider } from "@/i18n/i18n-provider";
import { ApiError } from "@/lib/api-client";
// Bundled rather than fetched: the CSP allows no font host, and the app has to
// look the same offline.
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/chakra-petch/500.css";
import "@fontsource/chakra-petch/600.css";
import "@fontsource/chakra-petch/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
// Display faces of the manufacturer themes (src/theme-variants.css).
import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/orbitron/600.css";
import "@fontsource/orbitron/700.css";
import "@fontsource/philosopher/400.css";
import "@fontsource/philosopher/700.css";
import "@fontsource/saira-semi-condensed/500.css";
import "@fontsource/saira-semi-condensed/600.css";
import "@fontsource/saira-semi-condensed/700.css";
import "@fontsource/saira-condensed/500.css";
import "@fontsource/saira-condensed/600.css";
// And the one of the new year (src/season.css).
import "@fontsource/bai-jamjuree/500.css";
import "@fontsource/bai-jamjuree/600.css";
import "@fontsource/bai-jamjuree/700.css";
import "@/styles.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        // Auth and not-found failures will not resolve themselves.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
          return false;
        }
        return failureCount < 2;
      },
    },
  },
});

markWindowKind();

/**
 * Windows where nobody can press « Retry »: the clicks go through them, or
 * only their page knows how to hide them. They start again on their own, a
 * few times at most in case the page fails every time.
 */
const UNATTENDED = ["radial", "notifications", "banners", "capture"];
const MAX_RELOADS = 3;

function reloadUnattended() {
  if (!UNATTENDED.includes(getCurrentWindow().label)) return;
  const reloads = Number(sessionStorage.getItem("crash-reloads") ?? 0);
  if (reloads >= MAX_RELOADS) return;
  sessionStorage.setItem("crash-reloads", String(reloads + 1));
  window.location.reload();
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Hash routing: the bundle is served from a file:// style origin. */}
      <HashRouter>
        <AuthProvider>
          {/* Inside the session rather than around it: a change of language
              remounts what is under it, and must not sign anyone out. */}
          <I18nProvider>
            <ThemeRoot />
            <ErrorBoundary
              onRetry={() => window.location.reload()}
              onCrash={reloadUnattended}
            >
              <App />
            </ErrorBoundary>
          </I18nProvider>
        </AuthProvider>
      </HashRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
