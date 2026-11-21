import assert from "node:assert/strict";
import { test } from "node:test";

test("runs TypeScript under Node's type stripping", () => {
  const sum: number = [1, 2, 3].reduce((total: number, n: number) => total + n, 0);
  assert.equal(sum, 6);
});
