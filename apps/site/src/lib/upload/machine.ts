import { copy } from "../../content/copy";
import type { FileMeta, RejectCode } from "./types";

export type DropStatus = "empty" | "selected" | "uploading" | "error" | "success";

export interface DropState {
  status: DropStatus;
  file: FileMeta | null;
  progress: number;
  error: string | null;
}

export type DropEvent =
  | { type: "choose"; file: FileMeta; maxBytes: number }
  | { type: "cta" }
  | { type: "progress"; pct: number }
  | { type: "done" }
  | { type: "fail"; code?: string }
  | { type: "reset" };

export const initialDropState: DropState = { status: "empty", file: null, progress: 0, error: null };

const ZIP_MIMES = new Set(["", "application/zip", "application/x-zip-compressed"]);

// Client-side validation is UX only; the server validates again (spec section 7).
export function validateFile(file: FileMeta, maxBytes: number): { ok: true } | { ok: false; code: RejectCode } {
  if (!/\.zip$/i.test(file.name)) return { ok: false, code: "wrong-type" };
  if (!ZIP_MIMES.has(file.type.toLowerCase())) return { ok: false, code: "wrong-type" };
  if (file.size <= 0) return { ok: false, code: "empty" };
  if (file.size > maxBytes) return { ok: false, code: "too-large" };
  return { ok: true };
}

export function formatSize(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)}${copy.act6.drop.sizeMb}`;
  return `${Math.max(1, Math.round(bytes / 1024))}${copy.act6.drop.sizeKb}`;
}

export function transition(state: DropState, event: DropEvent): DropState {
  switch (event.type) {
    case "choose": {
      if (state.status === "uploading") return state;
      const check = validateFile(event.file, event.maxBytes);
      if (!check.ok) return { status: "error", file: null, progress: 0, error: check.code };
      return { status: "selected", file: event.file, progress: 0, error: null };
    }
    case "cta":
      if (state.status !== "selected" || !state.file) return state;
      return { ...state, status: "uploading", progress: 0, error: null };
    case "progress":
      if (state.status !== "uploading") return state;
      return { ...state, progress: Math.max(0, Math.min(100, Math.round(event.pct))) };
    case "done":
      if (state.status !== "uploading") return state;
      return { ...state, status: "success", progress: 100 };
    case "fail":
      if (state.status !== "uploading") return state;
      return { status: "error", file: state.file, progress: state.progress, error: event.code ?? "upload" };
    case "reset":
      return { ...initialDropState };
    default:
      return state;
  }
}
