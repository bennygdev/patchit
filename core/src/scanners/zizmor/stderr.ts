import { isZizmorInput } from "./inputs.ts";
import { toScanPath } from "./paths.ts";

export type CollectMode = "repo_root" | "generic";

export type StderrFacts = {
  completed: Set<string>;
  // Valid YAML that isn't a workflow, action or Dependabot file: zizmor names these
  invalid: string[];
  // Skipped inputs without a usable name: YAML syntax errors, where zizmor gives no file
  unnamed: number;
  mode: CollectMode | null;
};

// The line formats of zizmor v1.32.0's default log level, pinned by the fixture tests
const COMPLETED = /^\s*INFO audit: zizmor: \S*\s*completed (.+)$/u;
const WARN = /^\s*WARN .*?zizmor::registry::input: (.*)$/u;
const SYNTAX = "failed to parse input: ";
const VALIDATE = "failed to validate file://";
const KIND_TAIL = /^ as [a-z][a-z -]*: /;
const ANSI = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, "g");

export function readStderr(
  stderr: Uint8Array,
  scanRoot: string,
  platform: NodeJS.Platform,
): StderrFacts {
  const facts: StderrFacts = { completed: new Set(), invalid: [], unnamed: 0, mode: null };
  const text = new TextDecoder("utf-8").decode(stderr).replace(ANSI, "");
  for (const line of text.split("\n").map((l) => l.replace(/\r$/, ""))) {
    const done = COMPLETED.exec(line)?.[1];
    if (done !== undefined) {
      const path = toScanPath(done, scanRoot, platform);
      if (path !== null) facts.completed.add(path);
      continue;
    }
    const warning = WARN.exec(line);
    if (warning === null) continue;
    if (line.includes("collect_from_repo_root{")) facts.mode = "repo_root";
    else if (facts.mode === null && line.includes("collect_from_generic_dir{")) {
      facts.mode = "generic";
    }
    const message = warning[1] ?? "";
    if (message.startsWith(SYNTAX)) facts.unnamed += 1;
    else if (message.startsWith(VALIDATE)) {
      const path = validatedPath(message.slice(VALIDATE.length), scanRoot, platform);
      if (path === null) facts.unnamed += 1;
      else facts.invalid.push(path);
    }
  }
  return facts;
}

// "<path> as <kind>: <why>", where the path itself may hold " as ": the longest input name wins
function validatedPath(rest: string, scanRoot: string, platform: NodeJS.Platform): string | null {
  let best: string | null = null;
  for (let at = rest.indexOf(" as "); at !== -1; at = rest.indexOf(" as ", at + 1)) {
    if (!KIND_TAIL.test(rest.slice(at))) continue;
    const path = toScanPath(rest.slice(0, at), scanRoot, platform);
    if (path !== null && isZizmorInput(path, "generic")) best = path;
  }
  return best;
}
