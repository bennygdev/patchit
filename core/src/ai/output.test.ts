import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { validReply } from "../../test/fixtures/ai/providers.ts";
import { OUTPUT_JSON_SCHEMA, parseReply } from "./output.ts";

const FP1 = "a".repeat(64);
const FP2 = "b".repeat(64);
const refs = new Map([
  ["f1", FP1],
  ["f2", FP2],
]);

const replyWith = (patch: Record<string, unknown>) =>
  JSON.stringify({ ...JSON.parse(validReply(["f1"])), ...patch });

describe("parseReply", () => {
  test("maps each sent ref to its fingerprint", () => {
    const parsed = parseReply(validReply(["f1", "f2"]), refs);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(
      parsed.output.findings.map((f) => f.fingerprint),
      [FP1, FP2],
    );
    assert.equal(parsed.dropped, 0);
  });

  test("drops refs that weren't sent, and repeats, without failing the reply", () => {
    const parsed = parseReply(validReply(["f1", "f9", "f1", "__proto__"]), refs);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(
      parsed.output.findings.map((f) => f.fingerprint),
      [FP1],
    );
    assert.equal(parsed.dropped, 3);
  });

  test("malformed JSON is invalid", () => {
    for (const text of ["", "not json", '{"summary": "cut', "[1, 2]", "null"]) {
      const parsed = parseReply(text, refs);
      assert.equal(parsed.ok, false, text);
    }
    assert.deepEqual(parseReply("{ nope", refs), { ok: false, problem: "not_json" });
  });

  test("a schema violation is invalid", () => {
    const cases = [
      replyWith({ confidence: "certain" }),
      replyWith({ summary: 42 }),
      replyWith({
        findings: [
          { ref: "f1", risk: "x", exploitability: "sure", likelyFalsePositive: false, reason: "" },
        ],
      }),
      replyWith({ findings: [{ ref: "f1", risk: "x", exploitability: "likely", reason: "" }] }),
      JSON.stringify({ summary: "x", findings: [], confidence: "low" }),
    ];
    for (const text of cases)
      assert.deepEqual(parseReply(text, refs), { ok: false, problem: "schema" });
  });

  test("an over-long field is invalid, at the limit it passes", () => {
    assert.equal(parseReply(replyWith({ summary: "s".repeat(600) }), refs).ok, true);
    for (const patch of [
      { summary: "s".repeat(601) },
      { fixNotes: "n".repeat(1201) },
      {
        findings: [
          {
            ref: "f1",
            risk: "r".repeat(1201),
            exploitability: "likely",
            likelyFalsePositive: false,
            reason: "",
          },
        ],
      },
      {
        findings: [
          {
            ref: "f1",
            risk: "",
            exploitability: "likely",
            likelyFalsePositive: true,
            reason: "x".repeat(601),
          },
        ],
      },
    ]) {
      assert.deepEqual(parseReply(replyWith(patch), refs), { ok: false, problem: "schema" });
    }
  });

  test("strips invisible and bidirectional characters from the text it keeps", () => {
    const rlo = String.fromCodePoint(0x202e);
    const zwsp = String.fromCodePoint(0x200b);
    const parsed = parseReply(replyWith({ summary: `safe${rlo}txt.exe${zwsp}` }), refs);
    assert.equal(parsed.ok && parsed.output.summary, "safetxt.exe");
  });

  test("accepts one fenced JSON block, nothing else around it", () => {
    assert.equal(parseReply(`\`\`\`json\n${validReply(["f1"])}\n\`\`\``, refs).ok, true);
    assert.equal(parseReply(`Here you go: ${validReply(["f1"])}`, refs).ok, false);
  });
});

describe("the schema sent to providers", () => {
  test("closes every object and leaves out length limits", () => {
    const text = JSON.stringify(OUTPUT_JSON_SCHEMA);
    assert.equal(text.includes("maxLength"), false);
    assert.equal(text.includes("minLength"), false);
    assert.deepEqual(OUTPUT_JSON_SCHEMA.required, [
      "summary",
      "findings",
      "fixNotes",
      "confidence",
    ]);
    assert.equal(OUTPUT_JSON_SCHEMA.additionalProperties, false);
    assert.equal(OUTPUT_JSON_SCHEMA.properties.findings.items.additionalProperties, false);
  });
});
