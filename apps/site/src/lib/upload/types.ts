export type UploadMode = "simulated" | "live";

export interface FileMeta {
  name: string;
  type: string;
  size: number;
}

export type UploadResult = { ok: true } | { ok: false; code: string };

export interface UploadClient {
  start(file: File, opts: { onProgress: (pct: number) => void; signal?: AbortSignal }): Promise<UploadResult>;
}

export type RejectCode = "wrong-type" | "too-large" | "empty";
