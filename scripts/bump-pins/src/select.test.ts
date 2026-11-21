import assert from "node:assert/strict";
import { test } from "node:test";
import type { Release } from "./github.ts";
import {
  checkAge,
  compareTags,
  MIN_RELEASE_AGE_MS,
  parseStableTag,
  pickRelease,
} from "./select.ts";

const NOW = new Date("2026-11-21T12:00:00Z");
const at = (msAgo: number) => new Date(NOW.getTime() - msAgo).toISOString();
const DAY = 24 * 60 * 60 * 1000;

function release(tag: string, msAgo: number, extra: Partial<Release> = {}): Release {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    immutable: true,
    published_at: at(msAgo),
    assets: [],
    ...extra,
  };
}

test("the 7-day rule: exactly 7 days is accepted, a millisecond less is not", () => {
  const exact = pickRelease([release("v1.0.0", MIN_RELEASE_AGE_MS)], NOW);
  assert.ok(exact.ok);
  const short = pickRelease([release("v1.0.0", MIN_RELEASE_AGE_MS - 1)], NOW);
  assert.equal(short.ok, false);
  assert.equal(short.ok ? "" : short.check, "age");
  const six = pickRelease([release("v1.0.1", 6 * DAY), release("v1.0.0", 30 * DAY)], NOW);
  assert.ok(six.ok);
  assert.equal(six.value.release.tag_name, "v1.0.0");
  assert.deepEqual(
    six.value.tooFresh.map((item) => item.tag_name),
    ["v1.0.1"],
  );
});

test("pre-releases, drafts, odd tags and unpublished releases never count", () => {
  const picked = pickRelease(
    [
      release("v2.0.0-rc.9", 20 * DAY, { prerelease: true }),
      release("v2.0.0-rc.10", 20 * DAY),
      release("v2.0.0", 20 * DAY, { draft: true }),
      release("v2.0.1", 20 * DAY, { prerelease: true }),
      release("v3.0.0", 20 * DAY, { published_at: null }),
      release("2.5.0", 20 * DAY),
      release("v1.9.0", 20 * DAY),
    ],
    NOW,
  );
  assert.ok(picked.ok);
  assert.equal(picked.value.release.tag_name, "v1.9.0");
});

test("the highest version wins, so a later backport can't pull the pin down", () => {
  const picked = pickRelease([release("v1.9.9", 8 * DAY), release("v2.1.0", 20 * DAY)], NOW);
  assert.ok(picked.ok);
  assert.equal(picked.value.release.tag_name, "v2.1.0");
});

test("an asset uploaded or changed under 7 days ago fails the age check", () => {
  const old = release("v1.0.0", 30 * DAY);
  const asset = (created: number, updated: number) => ({
    name: "tool_linux",
    size: 1,
    state: "uploaded",
    digest: null,
    created_at: at(created),
    updated_at: at(updated),
  });
  assert.ok(checkAge(old, [asset(30 * DAY, 30 * DAY)], NOW).ok);
  const swapped = checkAge(old, [asset(30 * DAY, 2 * DAY)], NOW);
  assert.equal(swapped.ok, false);
  assert.match(swapped.ok ? "" : swapped.message, /tool_linux was uploaded or changed 2 days ago/);
  assert.equal(checkAge(old, [asset(1 * DAY, 30 * DAY)], NOW).ok, false);
  assert.equal(checkAge(release("v1.0.0", 6 * DAY), [], NOW).ok, false);
});

test("stable tags only, compared as numbers", () => {
  for (const tag of ["v1.2", "1.2.3", "v1.2.3-rc.1", "v01.2.3", "v1.2.3 ", "V1.2.3"]) {
    assert.equal(parseStableTag(tag), null, tag);
  }
  assert.ok(compareTags("v1.10.0", "v1.9.9") > 0);
  assert.equal(compareTags("v2.7.1", "v2.7.1"), 0);
});
