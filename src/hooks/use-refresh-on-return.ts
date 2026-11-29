import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FRIENDS_KEY } from "@/hooks/use-friends";
import { onReturn } from "@/lib/polling";
import { REFINING_KEY } from "@/lib/refining";

/**
 * What the main window reads slowly while unattended (`lib/polling.ts`) is
 * read again the moment the reader comes back, so the menu's counts and the
 * home page are not three minutes behind.
 */
export function useRefreshOnReturn() {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onReturn(() => {
        for (const queryKey of [
          FRIENDS_KEY,
          REFINING_KEY,
          ["home", "squad"],
          ["presence", "org"],
        ]) {
          void queryClient.invalidateQueries({ queryKey });
        }
      }),
    [queryClient],
  );
}
