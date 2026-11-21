import assert from "node:assert/strict";
import { test } from "node:test";
import { apiErrorBody, errorCode, errorResponse } from "./errors.ts";

const valid = {
  error: {
    code: "invalid_request",
    message: "Plain words, saying what to do.",
    details: [{ path: "comment", problem: "A comment is required" }],
  },
};

test("an error response parses", () => {
  assert.equal(errorResponse.safeParse(valid).success, true);
});

test("an error response refuses unknown fields", () => {
  assert.equal(errorResponse.safeParse({ ...valid, stack: "x" }).success, false);
  const inner = { error: { ...valid.error, value: "sk-secret" } };
  assert.equal(errorResponse.safeParse(inner).success, false);
});

test("already_exists names the saved repository, and nothing else", () => {
  const exists = {
    error: {
      code: "already_exists",
      message: "This repository is already saved.",
      details: [{ repoId: "6acab32a-9a1c-4f01-b754-62db46c29f61" }],
    },
  };
  assert.equal(errorResponse.safeParse(exists).success, true);
  const leaky = { error: { ...exists.error, details: [{ repoId: "x", path: "/home" }] } };
  assert.equal(errorResponse.safeParse(leaky).success, false);
});

test("only the codes in the contract are accepted", () => {
  assert.equal(errorCode.safeParse("consent_mismatch").success, true);
  assert.equal(errorCode.safeParse("teapot").success, false);
  assert.equal(apiErrorBody.safeParse({ code: "x", message: "" }).success, false);
});
