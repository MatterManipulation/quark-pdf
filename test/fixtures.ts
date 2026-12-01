import { createHash } from "node:crypto";
import { Agents, Palette, Person, Poller } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { PDFDocument, StandardFonts } from "pdf-lib";

/** A PDF of US Letter pages, each with its lines of text from the top, one
 * line per entry: what the tests write, rebuild and read back. */
export async function makePdf(
  pages: readonly (readonly string[])[],
  title?: string,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  if (title) pdf.setTitle(title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([612, 792]);
    lines.forEach((line, index) => {
      page.drawText(line, { x: 72, y: 700 - index * 24, size: 14, font });
    });
  }
  return pdf.save();
}

/** A 1×1 PNG, standing in for the window's picture of what was marked. */
export const DOT_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** startQuark has no palette of its own (publishing to it dies), so tests on
 * the test clock stand in for it; runQuark checks the real index. */
export const withoutPalette = Layer.succeed(Palette, { publish: () => Effect.void });

/** Matter's person, but each notification goes to `notify` instead. */
export const notifying = (notify: (typeof Person.Service)["notify"]) =>
  Layer.effect(
    Person,
    Effect.map(Person, (person) => ({ ...person, notify })),
  );

/** Matter's pace, stood in for: no check runs on its own, so what a run does
 * comes from what it heard; `now` runs the check it was given, as a test asks. */
export const pacedByTest = () => {
  let check: Effect.Effect<unknown, unknown, Scope.Scope> = Effect.void;
  return {
    layer: Layer.succeed(Poller, {
      every: (_gap, given) =>
        Effect.sync(() => {
          check = given;
          return Effect.scoped(given);
        }),
    }),
    now: Effect.suspend(() => Effect.scoped(check)).pipe(Effect.orDie),
  };
};

/** startQuark has no Matter's agent to tell: a hand-off is told at once. */
export const toldAtOnce = Layer.effect(
  Agents,
  Effect.map(Agents, (agents) => ({ ...agents, tell: () => Effect.void })),
);

/** RC4, which the PDF standard security handler's revision 2 encrypts with. */
function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + (s[i] as number) + (key[i % key.length] as number)) & 255;
    [s[i], s[j]] = [s[j] as number, s[i] as number];
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let n = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + (s[i] as number)) & 255;
    [s[i], s[j]] = [s[j] as number, s[i] as number];
    out[n] = (data[n] as number) ^ (s[((s[i] as number) + (s[j] as number)) & 255] as number);
  }
  return out;
}
const md5 = (...parts: Uint8Array[]) => {
  const hash = createHash("md5");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
};
/** The 32 bytes a password is padded with (PDF 1.7, 7.6.3.3). */
const PADDING = Uint8Array.from(
  "28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a".match(/../g) ?? [],
  (byte) => Number.parseInt(byte, 16),
);
const padded = (password: string) => {
  const given = new TextEncoder().encode(password).subarray(0, 32);
  const out = new Uint8Array(32);
  out.set(given);
  out.set(PADDING.subarray(0, 32 - given.length), given.length);
  return out;
};
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** A one-page PDF a person can open only with `password`: the standard
 * security handler, revision 2 (RC4, 40-bit), its page's content encrypted
 * as a writer encrypts it (PDF 1.7, 7.6.3, algorithms 1 to 4). */
export function protectedPdf(password: string): Uint8Array {
  const id = md5(new TextEncoder().encode(`protected:${password}`));
  const permissions = -4;
  const owner = rc4(md5(padded(`owner:${password}`)).subarray(0, 5), padded(password));
  const p = new Uint8Array(4);
  new DataView(p.buffer).setInt32(0, permissions, true);
  const key = md5(padded(password), owner, p, id).subarray(0, 5);
  const user = rc4(key, PADDING);
  // Each object's own key: the file's, its number and its generation.
  const objectKey = (n: number) =>
    md5(key, Uint8Array.of(n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0)).subarray(0, 10);
  const content = rc4(objectKey(4), new TextEncoder().encode("0 0 m 300 300 l S"));
  const latin1 = (text: string) => Buffer.from(text, "latin1");
  const objects: Buffer[] = [
    latin1("<< /Type /Catalog /Pages 2 0 R >>"),
    latin1("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    latin1("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>"),
    Buffer.concat([
      latin1(`<< /Length ${content.length} >>\nstream\n`),
      Buffer.from(content),
      latin1("\nendstream"),
    ]),
    latin1(
      `<< /Filter /Standard /V 1 /R 2 /O <${hex(owner)}> /U <${hex(user)}> /P ${permissions} >>`,
    ),
  ];
  const parts: Buffer[] = [latin1("%PDF-1.4\n")];
  const offsets: number[] = [];
  let at = parts[0]?.length ?? 0;
  objects.forEach((body, index) => {
    const object = Buffer.concat([latin1(`${index + 1} 0 obj\n`), body, latin1("\nendobj\n")]);
    offsets.push(at);
    parts.push(object);
    at += object.length;
  });
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 5 0 R /ID [<${hex(id)}> <${hex(id)}>] >>`,
    "startxref",
    String(at),
    "%%EOF",
    "",
  ].join("\n");
  parts.push(latin1(xref));
  return new Uint8Array(Buffer.concat(parts));
}
