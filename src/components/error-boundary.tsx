import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "use-intl";
import { Button } from "@/components/ui";

function Crashed({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const t = useTranslations("Common");
  return (
    <div
      role="alert"
      data-tauri-drag-region
      className="m-2 flex flex-col items-center justify-center gap-3 rounded-nexus-sm bg-nexus-panel px-4 py-8 text-center"
    >
      <AlertTriangle className="h-8 w-8 text-amber-300/70" aria-hidden />
      <p className="max-w-md text-sm text-nexus-bright">{t("crashed")}</p>
      {error instanceof Error ? (
        <p className="max-w-md font-mono text-xs break-words text-nexus-accent/70">
          {error.message}
        </p>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onRetry}>
        {t("retry")}
      </Button>
    </div>
  );
}

/** A chunk that did not load: `lazy` remembers the failure for good. */
function isLoadFailure(error: unknown): boolean {
  return error instanceof Error && /dynamically imported module/i.test(error.message);
}

/**
 * Keeps a screen that fails while rendering from emptying its whole window.
 *
 * Without `onRetry`, the retry renders the children again; a window with
 * nothing around them reloads itself instead (`src/main.tsx`), and so does one
 * whose screen could not be loaded, which would only fail again. A new
 * `resetKey` retries too, without remounting children that did not fail.
 */
export default class ErrorBoundary extends Component<
  {
    children: ReactNode;
    resetKey?: string;
    onRetry?: () => void;
    onCrash?: () => void;
  },
  { failed: boolean; error: unknown }
> {
  state = { failed: false, error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("[ui] a screen failed to render", error, info.componentStack);
    this.props.onCrash?.();
  }

  componentDidUpdate(previous: { resetKey?: string }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false, error: null });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Crashed
        error={this.state.error}
        onRetry={
          this.props.onRetry ??
          (() =>
            isLoadFailure(this.state.error)
              ? window.location.reload()
              : this.setState({ failed: false, error: null }))
        }
      />
    );
  }
}
