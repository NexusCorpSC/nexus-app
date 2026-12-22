import { useLayoutEffect } from "react";

/**
 * Clears the opaque background painted by the global stylesheet, for the
 * frameless transparent windows (overlay, capture).
 *
 * Before the first paint: a window created on demand is already on screen when
 * its page renders, and would flash the opaque background over the game.
 *
 * Both elements are restored on unmount: leaving either transparent would
 * follow the window if it ever rendered another route.
 */
export function useTransparentWindow() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const { body } = document;

    const previous = {
      root: root.style.background,
      body: body.style.background,
    };

    root.style.background = "transparent";
    body.style.background = "transparent";

    return () => {
      root.style.background = previous.root;
      body.style.background = previous.body;
    };
  }, []);
}
