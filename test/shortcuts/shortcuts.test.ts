import { expect, test } from "vitest";
import { commands } from "../../src/service.js";

test("Open a PDF can run while typing when given keys in Settings", () => {
  expect(commands.open.spec.inFields).toBe(true);
});
