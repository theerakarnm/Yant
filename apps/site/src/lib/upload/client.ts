import { createLiveClient } from "./live";
import { SimulatedClient } from "./simulated";
import type { UploadClient, UploadMode } from "./types";

export function pickClient(mode: UploadMode): UploadClient {
  return mode === "live" ? createLiveClient() : new SimulatedClient();
}
