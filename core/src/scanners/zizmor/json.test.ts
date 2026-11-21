import assert from "node:assert/strict";
import { test } from "node:test";
import { captured, PLANTED } from "../../../test/fixtures/zizmor/captures.ts";
import { parseZizmorJson } from "./json.ts";

const SECRET = PLANTED[0];

// Every field that can hold workflow text, filled with the planted string
const hostile = [
  {
    ident: "template-injection",
    desc: "code injection via template expansion",
    url: "https://docs.zizmor.sh/audits/#template-injection",
    determinations: { confidence: "High", severity: "High", persona: SECRET },
    locations: [
      {
        symbolic: {
          key: { Local: { verbatim_path: "/scan/r/.github/workflows/a.yml", extra: SECRET } },
          annotation: "may expand into attacker-controllable code",
          route: { route: [{ Key: "jobs" }, { Index: 0, extra: SECRET }] },
          feature_kind: { Subfeature: { after: 0, fragment: { Raw: SECRET } } },
          kind: "Primary",
        },
        concrete: {
          location: {
            start_point: { row: 0, column: 0 },
            end_point: { row: 2, column: 0 },
            offset_span: { start: 0, end: 1 },
          },
          feature: SECRET,
          comments: [SECRET],
        },
      },
    ],
    ignored: false,
    fixes: [{ title: SECRET, key: { Local: { verbatim_path: SECRET } }, disposition: "unsafe" }],
    [SECRET]: SECRET,
  },
];

test("only allowlisted fields are kept: the planted text is gone", () => {
  const parsed = parseZizmorJson(Buffer.from(JSON.stringify(hostile)));
  assert.ok(parsed.ok);
  assert.ok(!JSON.stringify(parsed.value).includes(SECRET));
  assert.deepEqual(parsed.value[0]?.locations[0], {
    path: "/scan/r/.github/workflows/a.yml",
    annotation: "may expand into attacker-controllable code",
    route: [{ Key: "jobs" }, { Index: 0 }],
    kind: "Primary",
    line: 1,
    endLine: 2,
  });
});

test("the captured output parses, and its raw text fields are dropped", () => {
  const out = captured("linux", "bad").stdout;
  for (const field of ['"feature"', '"comments"', '"fixes"', "Subfeature"]) {
    assert.ok(out.includes(field), field);
  }
  const parsed = parseZizmorJson(out);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.length, 9);
  const text = JSON.stringify(parsed.value);
  for (const planted of PLANTED) assert.ok(!text.includes(planted));
  assert.ok(!text.includes("feature") && !text.includes("comments") && !text.includes("fixes"));
});

test("a non-local key gives no path, and bad shapes fail without echoing the input", () => {
  const remote = structuredClone(hostile);
  const first = remote[0]?.locations[0];
  assert.ok(first !== undefined);
  first.symbolic.key = { Remote: { slug: SECRET } } as never;
  const parsed = parseZizmorJson(Buffer.from(JSON.stringify(remote)));
  assert.ok(parsed.ok);
  assert.equal(parsed.value[0]?.locations[0]?.path, null);

  for (const bad of [
    "",
    `${SECRET}`,
    `[{"ident":"${SECRET}"}]`,
    JSON.stringify([{ ...hostile[0], ident: "Bad Rule" }]),
    JSON.stringify([{ ...hostile[0], locations: [] }]),
    JSON.stringify([{ ...hostile[0], determinations: { confidence: "Sure", severity: "High" } }]),
  ]) {
    const result = parseZizmorJson(Buffer.from(bad));
    assert.equal(result.ok, false, bad.slice(0, 40));
    assert.ok(!JSON.stringify(result).includes(SECRET));
  }
  assert.equal(parseZizmorJson(Buffer.from([0x5b, 0xff, 0x5d])).ok, false);
});
