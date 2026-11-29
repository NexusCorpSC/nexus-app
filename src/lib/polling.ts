/**
 * How often the main window reads the site, depending on whether anyone is
 * looking at it.
 *
 * The app stays open for whole play sessions, mostly behind the game or in
 * the notification area, and every watcher (orders, requests, refining,
 * friends, invitations…) used to keep its full pace the whole time: some
 * 12,000 requests a day per signed-in player, nearly all of them answered
 * "nothing new". While the window is attended, nothing changes. Once it has
 * been out of focus or hidden for two minutes, every read slows down
 * threefold; when the reader comes back, whatever is overdue is read at once.
 */

/** Out of focus this long, the window counts as unattended. */
const GRACE_MS = 2 * 60 * 1000;

/** How much slower the reads get while nobody is looking. */
const IDLE_FACTOR = 3;

let focused = typeof document === "undefined" ? true : document.hasFocus();
let hidden = typeof document === "undefined" ? false : document.hidden;
let leftAt: number | null = focused && !hidden ? null : Date.now();
let listening = false;
const returns = new Set<() => void>();

function update() {
  const present = focused && !hidden;
  if (present) {
    const wasIdle = leftAt !== null && Date.now() - leftAt >= GRACE_MS;
    leftAt = null;
    if (wasIdle) for (const back of [...returns]) back();
  } else if (leftAt === null) {
    leftAt = Date.now();
  }
}

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("focus", () => {
    focused = true;
    update();
  });
  window.addEventListener("blur", () => {
    focused = false;
    update();
  });
  document.addEventListener("visibilitychange", () => {
    hidden = document.hidden;
    update();
  });
  // The module was loaded before anyone listened: a focus gained in between
  // would otherwise be missed for good.
  focused = document.hasFocus();
  hidden = document.hidden;
  update();
}

/** Whether the window is in front, or was a moment ago. */
export function isAttended(now = Date.now()): boolean {
  listen();
  return leftAt === null || now - leftAt < GRACE_MS;
}

/**
 * The delay before the next read: `base` while the window is attended,
 * slower otherwise. For `refetchInterval`, pass it as a function so each
 * round asks again: `refetchInterval: () => pollInterval(base)`.
 */
export function pollInterval(base: number): number {
  return isAttended() ? base : base * IDLE_FACTOR;
}

/** Calls `back` when the reader returns to a window left unattended. */
export function onReturn(back: () => void): () => void {
  listen();
  returns.add(back);
  return () => returns.delete(back);
}

/**
 * Runs `look` now, then again and again at the pace of `pollInterval(base)`,
 * and right away when the reader returns if a read is overdue. Returns what
 * stops it.
 */
export function startPolling(look: () => unknown, base: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  let stopped = false;

  const run = () => {
    if (stopped) return;
    clearTimeout(timer);
    last = Date.now();
    void look();
    timer = setTimeout(run, pollInterval(base));
  };

  // Back in front: the slow delay armed while away gives way to the usual
  // one, counted from the last read.
  const stopReturn = onReturn(() => {
    if (stopped) return;
    const due = last + base - Date.now();
    if (due <= 0) {
      run();
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(run, due);
  });
  run();

  return () => {
    stopped = true;
    clearTimeout(timer);
    stopReturn();
  };
}
