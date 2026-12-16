import type { UploadClient, UploadResult } from "./types";

// Marker for scripts/release-check.ts: a production build must not ship this client.
export const SIMULATED_CLIENT_MARKER = "YANT_SIMULATED_CLIENT";

// Mirrors the reference's fake progress bar. Allowed only in dev or staging (Q14).
export class SimulatedClient implements UploadClient {
  start(
    _file: File,
    { onProgress, signal }: { onProgress: (pct: number) => void; signal?: AbortSignal },
  ): Promise<UploadResult> {
    return new Promise((resolve, reject) => {
      let pct = 0;
      const timer = setInterval(() => {
        pct = Math.min(100, pct + 4 + Math.round(Math.random() * 9));
        onProgress(pct);
        if (pct >= 100) {
          clearInterval(timer);
          resolve({ ok: true });
        }
      }, 260);
      signal?.addEventListener("abort", () => {
        clearInterval(timer);
        reject(new Error(`aborted:${SIMULATED_CLIENT_MARKER}`));
      });
    });
  }
}
