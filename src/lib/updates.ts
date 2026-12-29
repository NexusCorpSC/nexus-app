import { invoke } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { translator } from "@/i18n/translate";

/**
 * Self-update against the GitHub releases of the repository.
 *
 * The manifest (`latest.json`) is attached to each release by
 * `.github/workflows/release.yml`; the plugin compares its version with the one
 * this build carries and only reports a **higher** one. Nothing is ever
 * installed without the user saying so.
 *
 * The Microsoft Store version is the exception: the Store updates it, and none
 * of this applies.
 */

export type { Update };

export type UpdateProgress = {
  /** Bytes received so far. */
  downloaded: number;
  /** Total size, when the server announced one. */
  total: number | null;
};

/** Whether the app comes from the Microsoft Store, which updates it itself. */
export function isStoreInstall(): Promise<boolean> {
  return invoke<boolean>("is_store_install");
}

/** Opens the page of the Microsoft Store that installs the updates. */
export function openStoreUpdates(): Promise<void> {
  return invoke("open_store_updates");
}

/**
 * The available update, or `null` when this build is the latest or when the
 * Store is the one to say.
 */
export async function checkForUpdate(): Promise<Update | null> {
  if (await isStoreInstall()) return null;
  return check();
}

/**
 * Downloads the update and hands it to the installer.
 *
 * On Windows the plugin starts the installer and ends this process itself, so
 * nothing after this call runs — the installer brings the app back up (it is
 * given `/R`, from `installMode: "passive"`).
 */
export async function installUpdate(
  update: Update,
  onProgress: (progress: UpdateProgress) => void,
): Promise<void> {
  let downloaded = 0;
  let total: number | null = null;

  await update.downloadAndInstall((event) => {
    switch (event.event) {
      case "Started":
        total = event.data.contentLength ?? null;
        break;
      case "Progress":
        downloaded += event.data.chunkLength;
        break;
      case "Finished":
        downloaded = total ?? downloaded;
        break;
    }

    onProgress({ downloaded, total });
  });
}

/**
 * What went wrong, in a sentence a user can act on.
 *
 * The plugin's own messages are English and mention its internals; the two
 * cases worth telling apart are «no manifest to read» — which is also what an
 * unpublished release looks like — and the rest.
 */
export function describeUpdateError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const t = translator("Updates");

  if (/release not found|Could not fetch a valid release/i.test(message)) {
    return t("noRelease");
  }

  return t("checkFailed", { message });
}
