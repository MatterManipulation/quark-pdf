// Following: each followed file's folder is watched, window open or not, so
// off screen nothing runs while nothing changes. A folder rather than its file, as a
// rebuild often replaces the file.
import { watch } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import { Poller } from "@matter/sdk/backend";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { PdfLibrary } from "./library.js";
import type { Library } from "./model.js";
import { poll } from "./versions.js";

/** A rebuild writes in bursts: a look comes this long after the first change heard. */
const SETTLE = "300 millis";
/** With a window on screen, how often it looks for what a watch can't hear: a
 * folder deleted and made again, or one on a network drive. */
const CHECK_GAP = "10 seconds";

/** A folder as it was when watched: one deleted and made again is another (its inode). */
interface Watched {
  readonly folder: string;
  readonly inode: number;
}
/** The folders watched now, and the scope their watches live in. `folders`
 * is none once a watch broke, so the next look watches them all again. */
interface Watching {
  readonly folders: readonly Watched[] | undefined;
  readonly scope: Scope.Closeable;
}

/** Why a folder's watch ended: it never began, or it broke after it did. */
interface Unwatched {
  readonly broke: boolean;
  readonly error: unknown;
}

/** Each change in `folder`, until its watch ends. */
const changesIn = (folder: string) =>
  Stream.callback<void, Unwatched>((queue) =>
    Effect.acquireRelease(
      Effect.try({
        try: () => {
          const watcher = watch(folder, () => Queue.offerUnsafe(queue, undefined));
          watcher.on("error", (error) =>
            Queue.failCauseUnsafe(queue, Cause.fail({ broke: true, error })),
          );
          return watcher;
        },
        catch: (error): Unwatched => ({ broke: false, error }),
      }),
      (watcher) => Effect.sync(() => watcher.close()),
    ),
  );

/** What a look reads of the library: each file followed, and not with an agent. */
const followedNow = (library: Library) =>
  library.documents.flatMap((document) =>
    document.following && document.source && !document.handoff ? [document.source] : [],
  );

/** The followed files' folders that are there now, by inode. */
const followedFolders = Effect.gen(function* () {
  const { store } = yield* PdfLibrary;
  const folders = new Set(
    (yield* store.get).documents.flatMap((document) =>
      document.following && document.source ? [dirname(document.source)] : [],
    ),
  );
  const found = yield* Effect.forEach([...folders].sort(), (folder) =>
    Effect.promise(() =>
      stat(folder).then(
        (info): Watched[] => [{ folder, inode: info.ino }],
        // A folder that isn't there shows as its file's problem.
        () => [],
      ),
    ),
  );
  return found.flat();
});

export const followFiles = Effect.gen(function* () {
  const { store } = yield* PdfLibrary;
  const run = yield* Effect.scope;
  const heard = yield* Queue.sliding<void>(1);
  const watching = yield* Ref.make<Watching | undefined>(undefined);
  // A look heard during another runs after it, so what it heard is read.
  const lane = yield* Semaphore.make(1);

  /** Watches the folders followed now, unless they are the ones watched. */
  const rewatch = Effect.gen(function* () {
    const folders = yield* followedFolders;
    const before = yield* Ref.get(watching);
    if (before?.folders && Equal.equals(before.folders, folders)) return;
    if (before) yield* Scope.close(before.scope, Exit.void);
    const scope = yield* Scope.fork(run);
    yield* Ref.set(watching, { folders, scope });
    for (const { folder } of folders)
      yield* Stream.runForEach(changesIn(folder), () => Queue.offer(heard, undefined)).pipe(
        // Watched again at the next look; one that broke gets that look now.
        Effect.catch(({ broke, error }) =>
          Effect.logWarning(
            broke ? "A followed folder's watch broke" : "A followed folder can't be watched",
            Cause.die(error),
          ).pipe(
            Effect.annotateLogs({ folder }),
            Effect.andThen(Ref.update(watching, (now) => now && { ...now, folders: undefined })),
            Effect.andThen(broke ? Queue.offer(heard, undefined) : Effect.void),
          ),
        ),
        Effect.forkIn(scope),
      );
  });
  const look = lane.withPermit(Effect.andThen(rewatch, poll));

  // Off screen, only what a watch hears is looked at.
  yield* Effect.asVoid(Poller.every(CHECK_GAP, look));
  // A new file to follow, or a hand-off ending, needs a look too; what a
  // look itself saves (a version, a problem) doesn't.
  yield* store.changes.pipe(
    Stream.map(followedNow),
    Stream.changes,
    Stream.runForEach(() => Queue.offer(heard, undefined)),
    Effect.forkScoped,
  );
  // The look after a change is never put off by more changes: those heard
  // while it settles are its own, and those heard while it looks wait in
  // `heard` for one more.
  yield* Stream.fromQueue(heard).pipe(
    Stream.runForEach(() =>
      Effect.sleep(SETTLE).pipe(
        Effect.andThen(Queue.clear(heard)),
        Effect.andThen(look),
        Effect.catchCause((cause) => Effect.logWarning("Following files failed", cause)),
      ),
    ),
    Effect.forkScoped,
  );
});
