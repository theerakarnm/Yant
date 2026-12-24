import { spawn } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import type { CommandOutcome, CommandSpec } from "@yant/core";

const MAX_OUTPUT_BYTES = 1024 * 1024;
/** A small hostile file can produce a report many times its size. */
const MAX_REPORT_BYTES = 20 * 1024 * 1024;

const running = new Set<number>();

/** Runs one tool without a shell, with no host environment except PATH, and kills everything it started on timeout. */
export async function runCommand(spec: CommandSpec, cwd: string, home: string): Promise<CommandOutcome> {
  const engineEnv = { PATH: process.env.PATH ?? "", HOME: home, TMPDIR: home, LANG: "C.UTF-8" };
  // The sandbox keeps the tool away from the user's own files with these, so an adapter may add but not replace.
  if (Object.keys(spec.env ?? {}).some((name) => Object.hasOwn(engineEnv, name))) {
    return { status: "failed", reason: "The scanner tried to replace an environment variable that the engine sets." };
  }
  const outcome = await runProcess(spec, cwd, { ...engineEnv, ...spec.env });
  // Any other exit code decides the outcome by itself, whatever the tool left in the report.
  if (outcome.status !== "exited" || !spec.exitCodes[outcome.exitCode]?.read) return outcome;
  const info = await lstat(spec.reportPath).catch(() => undefined);
  if (!info?.isFile()) return outcome;
  if (info.size > MAX_REPORT_BYTES) return { status: "failed", reason: "The scanner report is too large to read." };
  return { ...outcome, report: await readFile(spec.reportPath, "utf8") };
}

function runProcess(spec: CommandSpec, cwd: string, env: Record<string, string>): Promise<CommandOutcome> {
  return new Promise((resolve) => {
    const [command, ...args] = spec.argv;
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true, // Its own process group, so the timeout can kill grandchildren too.
    });
    const { pid } = child;
    if (pid !== undefined) running.add(pid);
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (pid !== undefined) killGroup(pid);
      finish({ status: "timeout" });
    }, spec.timeoutMs);
    const finish = (outcome: CommandOutcome) => {
      clearTimeout(timer);
      if (pid !== undefined) running.delete(pid);
      resolve(outcome);
    };

    child.on("error", (error: NodeJS.ErrnoException) =>
      finish(
        error.code === "ENOENT"
          ? { status: "not-found" }
          : { status: "failed", reason: `The scanner could not start (${error.code ?? "unknown error"}).` },
      ),
    );
    child.on("close", (code, signal) => {
      if (timedOut) return;
      if (code === null) return finish({ status: "failed", reason: `The scanner was stopped by ${signal}.` });
      finish({ status: "exited", exitCode: code, stdout: stdout(), stderr: stderr(), report: undefined });
    });
  });
}

/** Keeps reading after the cap, because a tool blocks when nobody drains its pipe. Keeps the end: summaries come last. */
function collect(stream: NodeJS.ReadableStream): () => string {
  let kept = Buffer.alloc(0);
  stream.on("data", (chunk: Buffer) => {
    kept = Buffer.concat([kept, chunk]);
    if (kept.length > MAX_OUTPUT_BYTES) kept = kept.subarray(-MAX_OUTPUT_BYTES);
  });
  return () => kept.toString("utf8");
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
}

export function killRunningCommands(): void {
  for (const pid of running) killGroup(pid);
}
