import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Sent by Rust to the window it has just shown or hidden. */
const WINDOW_VISIBILITY_EVENT = "window://visibility";

/**
 * Whether this window is on screen.
 *
 * Told by Rust: the overlays are created hidden at startup, and over a game
 * they are always out of focus, so neither the focus nor `document.hidden`
 * says whether anyone can see them.
 */
export function useWindowVisible(): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let gone = false;
    // An event is newer than the initial answer, whichever lands first.
    let told = false;

    // With its target: a listener without one hears what Rust sends to every
    // window, `emit_to` included.
    const pending = listen<boolean>(
      WINDOW_VISIBILITY_EVENT,
      (event) => {
        told = true;
        setVisible(event.payload);
      },
      { target: getCurrentWindow().label },
    );
    // Asked once listening, so that nothing falls between the two.
    void pending
      .then(() => getCurrentWindow().isVisible())
      .then((initial) => {
        if (!gone && !told) setVisible(initial);
      })
      .catch((error) => {
        console.error("cannot follow the window visibility", error);
      });

    return () => {
      gone = true;
      void pending.then((stop) => stop()).catch(() => {});
    };
  }, []);

  return visible;
}
