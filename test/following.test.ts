// Following a file, on the real watch and the live clock. No check runs on
// its own here (Matter's pace is stood in for), so each version below came
// from what the watch heard.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Quark from "../src/index.js";
import { pdfService, toolsService } from "../src/service.js";
import { makePdf, pacedByTest, withoutPalette } from "./fixtures.js";

/** A run following `out/report.pdf` in its data folder, away from the
 * library's own file. */
const following = Effect.gen(function* () {
  const q = yield* startQuark(Quark, {
    provide: Layer.merge(withoutPalette, pacedByTest().layer),
  });
  const folder = join(q.dataDir, "out");
  const file = join(folder, "report.pdf");
  const write = (line: string) =>
    Effect.promise(async () => writeFile(file, await makePdf([[line]])));
  yield* Effect.promise(() => mkdir(folder));
  yield* write("First");
  return { q, folder, file, write };
});

const versions =
  (count: number) => (library: { documents: readonly { versions: readonly unknown[] }[] }) =>
    library.documents[0]?.versions.length === count;

it.live("a file saved in a followed folder becomes a version", () =>
  Effect.gen(function* () {
    const { q, file, write } = yield* following;
    yield* q.call(pdfService.addFile, { path: file });
    // Gone, then back: once its problem shows, its folder is watched.
    yield* Effect.promise(() => rm(file));
    yield* q.until(pdfService.state, (s) => s.documents[0]?.followProblem !== undefined);
    yield* write("Rebuilt");
    const state = yield* q.until(pdfService.state, versions(2));
    expect(state.documents[0]?.versions[1]?.author).toBe("file");
    expect(state.documents[0]?.followProblem).toBeUndefined();
  }),
);

it.live("a file followed from now on is looked at", () =>
  Effect.gen(function* () {
    const { q, file, write } = yield* following;
    const { document } = yield* q.agent.call(toolsService.open, { path: file, follow: false });
    yield* write("Changed while not followed");
    yield* q.call(pdfService.setFollowing, { document: document.id, following: true });
    yield* q.until(pdfService.state, versions(2));
  }),
);

it.live("a folder deleted and made again is heard once a look has seen it", () =>
  Effect.gen(function* () {
    const { q, folder, file, write } = yield* following;
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    yield* Effect.promise(() => rm(folder, { recursive: true }));
    const gone = (yield* q.until(
      pdfService.state,
      (s) => s.documents[0]?.followProblem !== undefined,
    )).documents[0]?.followProblem;
    yield* Effect.promise(() => mkdir(folder));
    // Half a PDF where its file was: the look following it again brings
    // reads it, so its folder, made again, is watched.
    yield* Effect.promise(() => writeFile(file, "%PDF-1.7"));
    yield* q.call(pdfService.setFollowing, { document: id, following: false });
    yield* q.call(pdfService.setFollowing, { document: id, following: true });
    yield* q.until(pdfService.state, (s) => {
      const problem = s.documents[0]?.followProblem;
      return problem !== undefined && problem !== gone;
    });
    yield* write("Rebuilt");
    yield* q.until(pdfService.state, versions(2));
  }),
);
