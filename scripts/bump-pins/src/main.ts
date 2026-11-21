import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createNet } from "@patchit/core/net/client";
import { currentHost, platformName } from "@patchit/core/scanners/install/platform";
import { parseCliArgs, USAGE } from "./args.ts";
import { EXIT_ERROR, EXIT_OK, EXIT_USAGE } from "./checks.ts";
import { printable, spawnRun } from "./process.ts";
import { runBumpPins } from "./run.ts";
import { findGh } from "./verifiers.ts";

const DEFAULT_PINS = fileURLToPath(
  new URL("../../../core/src/scanners/pins.json", import.meta.url),
);

// pnpm runs the script inside its package, so relative paths follow the folder it was started in
const BASE = process.env.INIT_CWD || process.cwd();

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    console.error(`${parsed.message}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  const options = parsed.options;
  if (options.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  // DESIGN.md §17.1: the release list and the downloads go through the allowlisted client
  const net = createNet({ version: "bump-pins", fetch: globalThis.fetch });
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || null;
  const secrets = [process.env.GH_TOKEN, process.env.GITHUB_TOKEN].filter(
    (value): value is string => value !== undefined && value !== "",
  );
  try {
    return await runBumpPins(
      {
        mode: options.mode,
        tools: options.tools,
        pinsPath: options.pinsPath === null ? DEFAULT_PINS : resolve(BASE, options.pinsPath),
      },
      {
        github: { api: net.forPurpose("github-api"), token },
        download: net.forPurpose("scanner-download"),
        run: spawnRun,
        now: () => new Date(),
        env: process.env,
        secrets,
        cacheDirs: options.cacheDirs.map((dir) => resolve(BASE, dir)),
        tempRoot: tmpdir(),
        platform: platformName(currentHost()),
        gh: options.gh === null ? findGh(process.env.PATH) : resolve(BASE, options.gh),
        log: (line) => console.log(line),
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Stopped by an unexpected error: ${printable(message, secrets)}`);
    return EXIT_ERROR;
  }
}

process.exitCode = await main(process.argv.slice(2));
