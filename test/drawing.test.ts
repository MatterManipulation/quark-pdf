import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { runQuark, startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import Quark from "../src/index.js";
import { pagesService, toolsService } from "../src/service.js";
import { DOT_PNG, makePdf, withoutPalette } from "./fixtures.js";

it.effect("an agent looks at pages, which Matter's window draws for it", () =>
  Effect.gen(function* () {
    const q = yield* runQuark({ folder: new URL("..", import.meta.url).pathname });
    const file = join(q.dataDir, "draft.pdf");
    yield* Effect.promise(async () => writeFile(file, await makePdf([["one"], ["two"]])));
    const call = yield* q.agent
      .mcp("matter_pdf_look", { path: file, pages: "2" })
      .pipe(Effect.forkScoped);
    const state = yield* q.until(pagesService.state, (s) => s.drawings.length === 1);
    const drawing = state.drawings[0];
    expect(drawing?.pages).toEqual([2]);
    if (!drawing) return yield* Effect.die("Missing drawing");
    yield* q.call(pagesService.drawn, { drawing: drawing.id, images: [DOT_PNG] });
    const result = yield* Fiber.join(call);
    // What follows, then the page after its caption.
    expect(result.content).toEqual([
      { type: "text", text: expect.stringContaining("draft.pdf") },
      { type: "text", text: "Page 2:" },
      { type: "image", data: DOT_PNG, mimeType: "image/png" },
    ]);
  }),
);
it.effect("only a version is drawn with its file's length, as a draft may change", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = join(q.dataDir, "draft.pdf");
    const bytes = yield* Effect.promise(() => makePdf([["one"]]));
    yield* Effect.promise(() => writeFile(file, bytes));
    const { document } = yield* q.agent.call(toolsService.open, { path: file });
    yield* q.agent.call(toolsService.look, { document: document.id }).pipe(Effect.forkScoped);
    yield* q.until(pagesService.state, (s) => s.drawings.length === 1);
    yield* q.agent.call(toolsService.look, { path: file }).pipe(Effect.forkScoped);
    const { drawings } = yield* q.until(pagesService.state, (s) => s.drawings.length === 2);
    expect(drawings.map((drawing) => drawing.bytes)).toEqual([bytes.length, undefined]);
  }),
);
it.effect("removes an interrupted drawing request", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = join(q.dataDir, "draft.pdf");
    yield* Effect.promise(async () => writeFile(file, await makePdf([["one"]])));
    const pending = yield* q.agent.call(toolsService.look, { path: file }).pipe(Effect.forkScoped);
    yield* q.until(pagesService.state, (s) => s.drawings.length === 1);
    yield* Fiber.interrupt(pending);
    expect((yield* q.read(pagesService.state)).drawings).toEqual([]);
  }),
);

it.effect("drawing times out on the Effect clock", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = join(q.dataDir, "draft.pdf");
    yield* Effect.promise(async () => writeFile(file, await makePdf([["one"]])));
    const pending = yield* q.agent
      .call(toolsService.look, { path: file })
      .pipe(Effect.flip, Effect.forkScoped);
    yield* q.until(pagesService.state, (s) => s.drawings.length === 1);
    yield* TestClock.adjust("20 seconds");
    expect((yield* Fiber.join(pending)).code).toBe("PAGES_UNAVAILABLE");
    expect((yield* q.read(pagesService.state)).drawings).toEqual([]);
  }),
);
