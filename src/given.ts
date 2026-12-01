// Files a caller names, as the disk answers for them: not there, or there and
// unreadable, each its own failure. Backend only: the window imports no Node.
import { readFile, stat } from "node:fs/promises";
import * as Effect from "effect/Effect";
import { FILE_NOT_FOUND, FILE_UNREADABLE } from "./errors.js";

/** A file a caller named as the disk answers for it: not there (`ENOENT`, or
 * a folder on the way that isn't one), or there and unreadable, each its own
 * failure, never one taken for the other. */
const given =
  <A>(read: (path: string) => Promise<A>) =>
  (path: string) =>
    Effect.tryPromise({
      try: () => read(path),
      catch: (cause) =>
        typeof cause === "object" &&
        cause !== null &&
        "code" in cause &&
        (cause.code === "ENOENT" || cause.code === "ENOTDIR")
          ? new FILE_NOT_FOUND({ path })
          : new FILE_UNREADABLE({ path }),
    });
/** The bytes of a file a caller named. */
export const readGiven = given((path) => readFile(path));
/** The size, time and inode of a file a caller named. */
export const statGiven = given((path) => stat(path));
