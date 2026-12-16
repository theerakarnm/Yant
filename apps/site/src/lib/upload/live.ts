import type { UploadClient, UploadResult } from "./types";

// BLOCKED until Q14, Q15, Q17, Q24, Q40 (spec section 7.3, build step 27).
// The contract must live in packages/contracts (option C). Until then live upload returns a stable code.
export function createLiveClient(_base = ""): UploadClient {
  return {
    start(): Promise<UploadResult> {
      return Promise.resolve({ ok: false, code: "UPLOAD_NOT_CONFIGURED" });
    },
  };
}
