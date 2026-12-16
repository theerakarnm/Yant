import { useEffect, useRef, useState } from "preact/hooks";
import { copy } from "../content/copy";
import { pickClient } from "../lib/upload/client";
import { type DropEvent, type DropState, formatSize, initialDropState, transition } from "../lib/upload/machine";
import type { UploadMode } from "../lib/upload/types";

interface DropCopy {
  emptyTitle: string;
  emptySub: string;
  zipChip: string;
  selectedHint: string;
  uploading: string;
  percent: string;
  sizeKb: string;
  sizeMb: string;
  error: string | null;
  success: string | null;
}

interface Props {
  drop: DropCopy;
  cta: string;
  maxBytes: number;
  uploadMode: UploadMode;
}

export default function Dropzone({ drop, cta, maxBytes, uploadMode }: Props) {
  const [state, setState] = useState<DropState>(initialDropState);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const uploadingRef = useRef(false);

  const dispatch = (event: DropEvent) => setState((s) => transition(s, event));

  useEffect(() => {
    if (barRef.current) barRef.current.style.transform = `scaleX(${state.progress / 100})`;
  }, [state.progress]);

  const chooseFile = (file: File | null | undefined) => {
    if (!file || uploadingRef.current) return;
    dispatch({ type: "choose", file: { name: file.name, type: file.type, size: file.size }, maxBytes });
  };

  const onInputChange = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    chooseFile(input.files?.[0] ?? null);
    input.value = "";
  };

  const pressCta = () => {
    if (uploadingRef.current) return;
    if (!state.file || state.status !== "selected") {
      inputRef.current?.click();
      return;
    }
    uploadingRef.current = true;
    dispatch({ type: "cta" });
    const client = pickClient(uploadMode);
    client
      .start(state.file as File, { onProgress: (pct) => dispatch({ type: "progress", pct }) })
      .then((result) => {
        uploadingRef.current = false;
        if (result.ok) dispatch({ type: "done" });
        else dispatch({ type: "fail", code: result.code });
      })
      .catch(() => {
        uploadingRef.current = false;
        dispatch({ type: "fail", code: "network" });
      });
  };

  const showEmpty =
    state.status === "empty" ||
    (state.status === "error" && !drop.error) ||
    (state.status === "success" && !drop.success);
  const showSelected = state.status === "selected";
  const showUploading = state.status === "uploading";
  const showError = state.status === "error" && Boolean(drop.error);
  const showSuccess = state.status === "success" && Boolean(drop.success);
  const isUploading = state.status === "uploading";

  return (
    <>
      <label
        class="y-drop y-spring y-rise"
        id="yDrop"
        data-state={state.status}
        data-over={over ? "true" : "false"}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && (e.currentTarget as HTMLElement).contains(next)) return;
          setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          chooseFile(e.dataTransfer?.files?.[0]);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip"
          class="y-sr"
          id="yFile"
          aria-label={drop.emptyTitle}
          disabled={isUploading}
          onChange={onInputChange}
        />
        {showEmpty && (
          <div class="a6-state" data-state="empty" role="status">
            <svg
              class="a6-upico"
              width="44"
              height="44"
              viewBox="0 0 24 24"
              fill="none"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 16V4" />
              <path d="m7 9 5-5 5 5" />
              <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
            </svg>
            <span class="a6-droptitle">{drop.emptyTitle}</span>
            <span class="a6-dropsub">{drop.emptySub}</span>
          </div>
        )}
        {showSelected && state.file && (
          <div class="a6-state" data-state="selected" role="status">
            <div class="a6-selfile">
              <span class="m a6-zipchip">{drop.zipChip}</span>
              <div class="a6-fmeta">
                <span class="m a6-fname">{state.file.name}</span>
                <span class="m a6-fsize">{formatSize(state.file.size)}</span>
              </div>
              <span class="ck ck--22" aria-hidden="true"></span>
            </div>
            <span class="a6-hint">{drop.selectedHint}</span>
          </div>
        )}
        {showUploading && state.file && (
          <div class="a6-state" data-state="uploading" role="status">
            <span class="m a6-uname">{state.file.name}</span>
            <div class="a6-bar">
              <div class="a6-barfill" ref={barRef} />
            </div>
            <span class="a6-uptxt">
              {drop.uploading}
              <span class="m">
                <span>{state.progress}</span>
                {drop.percent}
              </span>
            </span>
          </div>
        )}
        {showError && (
          <div class="a6-state" data-state="error" role="status">
            <span class="a6-droptitle">{drop.error}</span>
          </div>
        )}
        {showSuccess && (
          <div class="a6-state" data-state="success" role="status">
            <span class="a6-droptitle">{drop.success}</span>
          </div>
        )}
      </label>
      <div class="y-spring a6-cta-wrap">
        <span class="y-glow-r" aria-hidden="true"></span>
        <button class="y-cta" id="yScan" type="button" aria-disabled={isUploading} onClick={pressCta}>
          {cta}
        </button>
      </div>
    </>
  );
}
