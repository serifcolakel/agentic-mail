import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

export const AUTO_UPDATE_CHECK_KEY = "velox_auto_update_check";

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function autoUpdateCheckEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_UPDATE_CHECK_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setAutoUpdateCheckEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_UPDATE_CHECK_KEY, String(enabled));
  } catch {
    // storage unavailable
  }
}

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return "0.0.0";
  try {
    return await getVersion();
  } catch {
    return "0.0.0";
  }
}

/** Returns the available update, or null when the app is current/offline. */
export async function checkForUpdate(): Promise<Update | null> {
  if (!isTauriRuntime()) return null;
  return check({ timeout: 15_000 });
}

export async function installUpdate(
  update: Update,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<void> {
  let downloaded = 0;
  let total: number | null = null;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength ?? null;
      downloaded = 0;
      onProgress?.({ downloaded, total });
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onProgress?.({ downloaded, total });
    } else if (event.event === "Finished") {
      onProgress?.({ downloaded, total });
    }
  });
  await relaunch();
}
