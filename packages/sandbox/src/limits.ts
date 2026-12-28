const MB = 1024 * 1024;

/** The default limits of the intake, which are also the highest ones a host may ask for. */
export const INTAKE_LIMITS = {
  maxArchiveBytes: 100 * MB,
  maxEntries: 250_000,
  maxFiles: 100_000,
  /** For the files that are kept, so scanning a home folder by mistake cannot fill the disk. */
  maxTotalBytes: 500 * MB,
  /** A larger file is left out with a note. Every other limit rejects the input. */
  maxFileBytes: 5 * MB,
  maxPathBytes: 800,
  maxPathDepth: 64,
  maxExtractSeconds: 120,
} as const;

/** The limits of one job. For a directory only the number and the size of files count. */
export type IntakeLimits = { [Name in keyof typeof INTAKE_LIMITS]: number };

/** Fills the gaps with the defaults. An explicit `undefined` counts as a gap, or it would switch the limit off. */
export function resolveLimits(lowered: Partial<IntakeLimits>): IntakeLimits {
  return {
    maxArchiveBytes: lowered.maxArchiveBytes ?? INTAKE_LIMITS.maxArchiveBytes,
    maxEntries: lowered.maxEntries ?? INTAKE_LIMITS.maxEntries,
    maxFiles: lowered.maxFiles ?? INTAKE_LIMITS.maxFiles,
    maxTotalBytes: lowered.maxTotalBytes ?? INTAKE_LIMITS.maxTotalBytes,
    maxFileBytes: lowered.maxFileBytes ?? INTAKE_LIMITS.maxFileBytes,
    maxPathBytes: lowered.maxPathBytes ?? INTAKE_LIMITS.maxPathBytes,
    maxPathDepth: lowered.maxPathDepth ?? INTAKE_LIMITS.maxPathDepth,
    maxExtractSeconds: lowered.maxExtractSeconds ?? INTAKE_LIMITS.maxExtractSeconds,
  };
}

export const describeSize = (bytes: number) => (bytes % MB === 0 ? `${bytes / MB} MB` : `${bytes} bytes`);
