import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Pins, PlatformName, ToolName, ToolPin } from "@patchit/core/scanners/install/pins";
import { buildPin, type PinDeps } from "./build-pin.ts";
import {
  type CheckFailure,
  type CheckName,
  errored,
  exitCodeFor,
  failed,
  type Log,
  type Outcome,
  ok,
  passed,
  refused,
} from "./checks.ts";
import { diffPin } from "./diff.ts";
import { type GithubDeps, listReleases, releaseByTag } from "./github.ts";
import { readPins, writePins } from "./pins-file.ts";
import { ghEnv, type Run } from "./process.ts";
import { compareTags, pickRelease } from "./select.ts";
import type { Verifiers } from "./signature-step.ts";
import { TOOL_SPECS, type ToolSpec } from "./tools.ts";
import { COSIGN, SLSA_VERIFIER, type VerifierPin } from "./verifier-pins.ts";
import { checkGh, fetchVerifier } from "./verifiers.ts";

export type Mode = "bump" | "check";

export type BumpOptions = {
  readonly mode: Mode;
  readonly tools: readonly ToolName[];
  readonly pinsPath: string;
};

export type BumpDeps = {
  readonly github: GithubDeps;
  readonly download: typeof fetch;
  readonly run: Run;
  readonly now: () => Date;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly secrets: readonly string[];
  readonly cacheDirs: readonly string[];
  readonly tempRoot: string;
  // The maintainer's own platform, for picking the cosign and slsa-verifier builds
  readonly platform: PlatformName | null;
  readonly gh: string | null;
  readonly log: Log;
  // Tests swap in pins for fake verifier builds
  readonly verifierPins?: { readonly cosign: VerifierPin; readonly slsa: VerifierPin };
};

type Result = { tool: ToolName; outcome: Outcome<ToolPin> };

export async function runBumpPins(options: BumpOptions, deps: BumpDeps): Promise<number> {
  const log = deps.log;
  const current = await readPins(options.pinsPath);
  if (!current.ok) {
    failed(log, current);
    return exitCodeFor([current]);
  }
  const results: Result[] = [];
  const workRoot = await mkdtemp(join(deps.tempRoot, "patchit-bump-pins-"));
  try {
    const pinDeps: PinDeps = { ...deps, now: deps.now(), verifiers: verifiersFor(deps, workRoot) };
    for (const tool of options.tools) {
      const spec = TOOL_SPECS[tool];
      log("");
      log(`${spec.label} (${spec.repo})`);
      const recorded = current.value.tools[tool];
      const workDir = join(workRoot, tool);
      const outcome =
        options.mode === "check"
          ? await checkTool(spec, recorded, workDir, pinDeps, deps.github)
          : await bumpTool(spec, recorded, workDir, pinDeps, deps.github);
      if (!outcome.ok) failed(log, outcome);
      results.push({ tool, outcome });
    }
  } finally {
    await rm(workRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return finish(options, current.value, results, log);
}

async function checkTool(
  spec: ToolSpec,
  recorded: ToolPin,
  workDir: string,
  deps: PinDeps,
  github: GithubDeps,
): Promise<Outcome<ToolPin>> {
  const release = await releaseByTag(github, spec.repo, recorded.version);
  if (!release.ok) return release;
  passed(deps.log, "release", `${recorded.version} is on GitHub`);
  const built = await buildPin(spec, release.value, workDir, deps);
  if (!built.ok) return built;
  const same = matchesRecorded(recorded, built.value, deps.log);
  if (!same.ok) return same;
  passed(deps.log, "pin", "every field in pins.json matches what was verified");
  const newer = await listReleases(github, spec.repo);
  const picked = newer.ok ? pickRelease(newer.value, deps.now) : null;
  if (picked?.ok === true && compareTags(picked.value.release.tag_name, recorded.version) > 0) {
    deps.log(
      `  note    release: ${picked.value.release.tag_name} is eligible; run without --check to bump`,
    );
  }
  return built;
}

async function bumpTool(
  spec: ToolSpec,
  recorded: ToolPin,
  workDir: string,
  deps: PinDeps,
  github: GithubDeps,
): Promise<Outcome<ToolPin>> {
  const releases = await listReleases(github, spec.repo);
  if (!releases.ok) return releases;
  const picked = pickRelease(releases.value, deps.now);
  if (!picked.ok) return picked;
  const tag = picked.value.release.tag_name;
  for (const fresh of picked.value.tooFresh) {
    deps.log(
      `  note    age: ${fresh.tag_name} is newer but under 7 days old (${fresh.published_at})`,
    );
  }
  passed(deps.log, "release", `${tag} is the highest stable release at least 7 days old`);
  if (compareTags(tag, recorded.version) < 0) {
    return refused(
      "downgrade",
      `${tag} is older than the pinned ${recorded.version}; pins never go down.`,
    );
  }
  const built = await buildPin(spec, picked.value.release, workDir, deps);
  if (!built.ok || built.value.version !== recorded.version) return built;
  const same = matchesRecorded(recorded, built.value, deps.log);
  return same.ok ? built : same;
}

// The most telling check names a mismatch: a changed hash before a changed date
const MISMATCH_ORDER: readonly CheckName[] = ["local-hash", "binary", "signature", "immutable"];

// A published version never changes: the same version with other hashes is refused, not re-pinned
function matchesRecorded(recorded: ToolPin, fresh: ToolPin, log: Log): Outcome<void> {
  const changes = diffPin(recorded, fresh);
  if (changes.length === 0) return ok(undefined);
  for (const change of changes) log(`          ${change.text}`);
  const fields = changes.map((change) => change.field).join(", ");
  const check = MISMATCH_ORDER.find((name) => changes.some((change) => change.check === name));
  return refused(check ?? "pin", `pins.json disagrees with GitHub on ${fields}.`);
}

function once<T>(make: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | undefined;
  return () => {
    promise ??= make();
    return promise;
  };
}

// Each verifier is fetched and checked once per run, on first use
function verifiersFor(deps: BumpDeps, workRoot: string): Verifiers {
  const fetchDeps = {
    download: deps.download,
    dir: join(workRoot, "bin"),
    cacheDirs: deps.cacheDirs,
  };
  const pins = deps.verifierPins ?? { cosign: COSIGN, slsa: SLSA_VERIFIER };
  const pinned = (pin: VerifierPin) =>
    once(async () => {
      const got = await fetchVerifier(pin, deps.platform, fetchDeps);
      if (got.ok) {
        passed(deps.log, "verifier", `${pin.name} ${pin.version} matches its pinned SHA-256`);
      }
      return got;
    });
  return {
    cosign: pinned(pins.cosign),
    slsa: pinned(pins.slsa),
    gh: once(async () => {
      const gh = deps.gh;
      if (gh === null) {
        return errored("verifier", "gh isn't on PATH. Install GitHub CLI or pass --gh <path>.");
      }
      const env = ghEnv(deps.env, join(workRoot, "gh-cache"));
      const version = await checkGh(deps.run, gh, env, workRoot);
      if (!version.ok) return version;
      passed(deps.log, "verifier", `gh ${version.value} (at least the pinned minimum)`);
      return ok(gh);
    }),
  };
}

async function finish(
  options: BumpOptions,
  current: Pins,
  results: readonly Result[],
  log: Log,
): Promise<number> {
  const failures: CheckFailure[] = [];
  const tools = { ...current.tools };
  log("");
  log("Summary");
  for (const { tool, outcome } of results) {
    if (!outcome.ok) {
      failures.push(outcome);
      log(
        `  ${tool.padEnd(12)} ${outcome.severity === "refused" ? "FAILED" : "ERROR"} at ${outcome.check}`,
      );
      continue;
    }
    const before = current.tools[tool];
    const changes = diffPin(before, outcome.value);
    const what =
      options.mode === "check"
        ? "verified"
        : changes.length === 0
          ? "unchanged"
          : `${before.version} → ${outcome.value.version} (${changes.length} fields changed)`;
    log(`  ${tool.padEnd(12)} ${outcome.value.version.padEnd(9)} ${what}`);
    if (options.mode === "bump") for (const change of changes) log(`      ${change.text}`);
    tools[tool] = outcome.value;
  }
  if (failures.length > 0) {
    log(options.mode === "check" ? "pins.json was not changed." : "Nothing was written.");
    return exitCodeFor(failures);
  }
  if (options.mode === "check") return exitCodeFor([]);
  const changed = results.some(({ tool }) => diffPin(current.tools[tool], tools[tool]).length > 0);
  if (!changed) {
    log("pins.json is already up to date.");
    return exitCodeFor([]);
  }
  const written = await writePins(options.pinsPath, { ...current, tools });
  if (!written.ok) {
    failed(log, written);
    return exitCodeFor([written]);
  }
  log(`Wrote ${options.pinsPath} for review. Nothing was committed.`);
  log("Before the pull request: run the scanner integration tests and read the release notes.");
  return exitCodeFor([]);
}
