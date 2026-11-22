import assert from "node:assert/strict";
import { test } from "node:test";
import { urlParts } from "./url-breaks.ts";

test("breaks after slashes and before dots, never inside the scheme's //", () => {
  assert.deepEqual(urlParts("https://api.anthropic.com"), [
    "https://",
    "api",
    ".anthropic",
    ".com",
  ]);
  assert.deepEqual(urlParts("https://generativelanguage.googleapis.com/v1beta/openai/"), [
    "https://",
    "generativelanguage",
    ".googleapis",
    ".com/",
    "v1beta/",
    "openai/",
  ]);
});

test("a port, a query and a bare host", () => {
  assert.deepEqual(urlParts("http://localhost:11434/v1"), ["http://", "localhost:11434/", "v1"]);
  assert.deepEqual(urlParts("https://x.test/a?b=1&c"), [
    "https://",
    "x",
    ".test/",
    "a",
    "?b",
    "=1",
    "&c",
  ]);
  assert.deepEqual(urlParts("localhost"), ["localhost"]);
  assert.deepEqual(urlParts(""), []);
});

test("joining the parts gives the URL back", () => {
  const url = "https://example.test:8443/openai/v1/?x=y#z";
  assert.equal(urlParts(url).join(""), url);
});
