import { useEffect, useState } from "react";
import { newYearClock, type NewYearClock } from "@/lib/new-year";

function read(): NewYearClock {
  const now = Date.now();
  return newYearClock(now, new Date(now).getTimezoneOffset());
}

/** What the dials show, every second until the player's own midnight. */
export function useNewYearClock(): NewYearClock {
  const [clock, setClock] = useState(read);
  const { begun } = clock;
  useEffect(() => {
    if (begun) return;
    const tick = window.setInterval(() => setClock(read()), 1000);
    return () => window.clearInterval(tick);
  }, [begun]);
  return clock;
}
