import type { ErrorDetail } from "@patchit/core/api/errors";
import { stripControl } from "@patchit/core/scanners/run/output";
import type { ZodError } from "zod";
import { apiError } from "./errors.ts";

export type InputPart = "body" | "query" | "params";

const MAX_DETAILS = 100;
const MAX_PATH = 200;

// DESIGN.md §16.2: each problem is said in our words, so nothing the client sent comes back
const PROBLEMS: Readonly<Record<string, string>> = {
  invalid_type: "has the wrong type",
  too_big: "is too long or too large",
  too_small: "is too short or too small",
  invalid_format: "isn't in the expected format",
  not_multiple_of: "isn't an allowed number",
  unrecognized_keys: "has fields that aren't allowed",
  invalid_union: "doesn't match any allowed shape",
  invalid_key: "has a key that isn't allowed",
  invalid_element: "has an entry that isn't allowed",
  invalid_value: "isn't one of the allowed values",
};

export function issueDetails(error: ZodError, part: InputPart): ErrorDetail[] {
  return error.issues.slice(0, MAX_DETAILS).map((issue) => {
    const segments = [part === "body" ? null : part, ...issue.path.map(String)].filter(
      (segment) => segment !== null,
    );
    const path = stripControl(segments.join(".") || part).slice(0, MAX_PATH);
    // Custom issues carry the shared schemas' own words
    const problem = issue.code === "custom" ? issue.message : (PROBLEMS[issue.code] ?? "is wrong");
    return { path, problem };
  });
}

export function invalidInput(error: ZodError, part: InputPart): Response {
  const message = "Some fields aren't right; details lists each one.";
  return apiError("invalid_request", message, issueDetails(error, part));
}
