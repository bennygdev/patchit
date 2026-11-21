import { parseArgs } from "node:util";
import { TOOL_NAMES, type ToolName } from "@patchit/core/scanners/install/pins";
import type { Mode } from "./run.ts";

export const USAGE = `Usage: pnpm bump-pins [--check] [--tool <name>]... [--pins <file>] [--cache <dir>]... [--gh <path>]

Picks the highest stable release of each scanner that is at least 7 days old, verifies it
(immutable release, both SHA-256 channels, exact signer identity, extracted binary), and writes
core/src/scanners/pins.json for review. It never commits.

  --check         verify the current pins.json against GitHub; change nothing
  --tool <name>   only this tool (${TOOL_NAMES.join(", ")}); repeatable
  --pins <file>   the pins file to read and write (default: core/src/scanners/pins.json)
  --cache <dir>   use matching files from this folder instead of downloading; still hash-checked
  --gh <path>     the GitHub CLI to use for gh attestation verify (default: gh on PATH)

Exit codes: 0 all checks passed, 1 a check refused a release, 2 bad usage, 3 a check couldn't run.`;

export type CliOptions = {
  mode: Mode;
  tools: ToolName[];
  pinsPath: string | null;
  cacheDirs: string[];
  gh: string | null;
  help: boolean;
};

export type ParsedArgs = { ok: true; options: CliOptions } | { ok: false; message: string };

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(argv).values;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Bad arguments." };
  }
  const tools: ToolName[] = [];
  for (const name of values.tool ?? []) {
    if (!isToolName(name)) return { ok: false, message: `Unknown tool ${JSON.stringify(name)}.` };
    if (!tools.includes(name)) tools.push(name);
  }
  return {
    ok: true,
    options: {
      mode: values.check === true ? "check" : "bump",
      tools: tools.length > 0 ? TOOL_NAMES.filter((tool) => tools.includes(tool)) : [...TOOL_NAMES],
      pinsPath: values.pins ?? null,
      cacheDirs: values.cache ?? [],
      gh: values.gh ?? null,
      help: values.help === true,
    },
  };
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      check: { type: "boolean" },
      tool: { type: "string", multiple: true },
      pins: { type: "string" },
      cache: { type: "string", multiple: true },
      gh: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
}
