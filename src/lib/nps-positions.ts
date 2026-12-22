import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Fix } from "@/lib/nps";

/** The NPS readings, which Rust sends to every window (`nps.rs`). */
const POSITION_EVENT = "nps://position";

/**
 * Follows the player's positions: first the ones read before this window
 * existed, oldest first, then each new one. Returns how to stop.
 */
export function followPositions(handler: (fix: Fix) => void): () => void {
  let gone = false;
  let latest = 0;
  const take = (fix: Fix) => {
    // One read while catching up can come both ways.
    if (gone || fix.at <= latest) return;
    latest = fix.at;
    handler(fix);
  };

  let caughtUp = false;
  const early: Fix[] = [];
  const pending = listen<Fix>(POSITION_EVENT, (event) => {
    if (caughtUp) take(event.payload);
    else early.push(event.payload);
  });
  // Asked once listening, so that nothing falls between the two.
  void pending
    .then(() => invoke<Fix[]>("nps_recent_positions"))
    .then((missed) => missed.forEach(take))
    .catch((error) => console.error("cannot follow the positions", error))
    .finally(() => {
      caughtUp = true;
      early.forEach(take);
    });

  return () => {
    gone = true;
    void pending.then((stop) => stop()).catch(() => {});
  };
}
