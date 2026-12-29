import { fstatSync, readSync } from "node:fs";
import { RandomAccessReader } from "yauzl";
import { RejectedInputError } from "./input-error.ts";

/**
 * Gives yauzl and the engine the bytes of an open archive. A range that is not inside the file is a damaged archive, and
 * never reaches the file system, which throws at positions from 2^53. Reads are synchronous: that is several times
 * faster for many short records, and no read can still be running when the file is closed.
 */
export class ArchiveReader extends RandomAccessReader {
  readonly size: number;
  readonly #file: number;

  constructor(file: number) {
    super();
    this.#file = file;
    this.size = fstatSync(file).size;
  }

  /** The bytes from `start` up to, but without, `end`. */
  bytes(start: number, end: number): Buffer {
    const isInside = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end <= this.size;
    if (!isInside || end < start) throw new RejectedInputError("zip_corrupt");
    const buffer = Buffer.alloc(end - start);
    for (let filled = 0; filled < buffer.length; ) {
      const count = readSync(this.#file, buffer, filled, buffer.length - filled, start + filled);
      if (count === 0) throw new RejectedInputError("zip_corrupt"); // The file became shorter.
      filled += count;
    }
    return buffer;
  }

  /** What yauzl calls. */
  override read(
    buffer: Buffer,
    offset: number,
    length: number,
    position: number,
    callback: (error: Error | null) => void,
  ): void {
    let failure: Error | null = null;
    try {
      this.bytes(position, position + length).copy(buffer, offset);
    } catch (error) {
      failure = error instanceof Error ? error : new Error("the archive cannot be read");
    }
    callback(failure);
  }
}
