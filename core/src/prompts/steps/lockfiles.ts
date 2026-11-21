import {
  cmd,
  cmdOrLeftOut,
  code,
  LEFT_OUT,
  leftOutCheck,
  lit,
  nameKind,
  safeValue,
  type Value,
  val,
} from "../values.ts";

export type LockTool = "npm" | "pnpm" | "yarn" | "cargo" | "go" | "uv" | "pip" | "other";

// DESIGN.md §9.6: the package manager each lockfile belongs to
const TOOLS = new Map<string, LockTool>([
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["Cargo.lock", "cargo"],
  ["go.mod", "go"],
  ["uv.lock", "uv"],
  ["requirements.txt", "pip"],
]);

export function lockTool(path: string): LockTool {
  return TOOLS.get(path.split("/").pop() ?? path) ?? "other";
}

export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function findingList(numbers: readonly number[]): string {
  const last = numbers[numbers.length - 1];
  if (numbers.length === 1) return `finding ${last}`;
  return `findings ${numbers.slice(0, -1).join(", ")} and ${last}`;
}

// A lockfile patchit won't print is named by its findings' numbers, so two of them never blur
export function lockfileText(path: string, findings: readonly number[]): string {
  const fallback =
    findings.length === 0 ? "a lockfile" : `the lockfile in ${findingList(findings)}`;
  return code("path", path, fallback);
}

export function folderText(path: string): string {
  const dir = folderOf(path);
  return dir === "" ? "the repository root" : code("path", dir, "that lockfile's folder");
}

export type UpgradeStep = {
  ecosystem: string;
  name: string;
  from: string;
  // null: the version the agent picked from the target's list
  to: string | null;
  path: string;
  // The numbers in <findings> of the findings in this lockfile
  findings: readonly number[];
};

const INDENT = "   ";
const COMMAND_INDENT = "     ";

// npm writes `^<to>` over an exact pin unless told otherwise; pnpm keeps the pin's own form
function npmStep(u: UpgradeStep, n: Value, t: Value, entry: string): string {
  const lock = lockfileText(u.path, u.findings);
  const name = code(nameKind(u.ecosystem), u.name, "this package");
  const exact = safeValue("version", u.from) ?? "1.2.3";
  return [
    `For ${lock}, in ${folderText(u.path)}:`,
    `${INDENT}- If the \`package.json\` there lists ${name} itself at an exact version (just the number, such as \`${exact}\`), run:`,
    `${COMMAND_INDENT}${cmdOrLeftOut(cmd`npm install ${n}@${t} --save-exact --ignore-scripts`)}`,
    `${INDENT}- If it lists ${name} itself with a range (such as \`^${exact}\`), run:`,
    `${COMMAND_INDENT}${cmdOrLeftOut(cmd`npm install ${n}@${t} --ignore-scripts`)}`,
    `${INDENT}- If it doesn't list it, another package pulls ${name} in. Add ${entry} to \`overrides\` in that \`package.json\`, then run:`,
    `${COMMAND_INDENT}\`npm install --ignore-scripts\``,
  ].join("\n");
}

// DESIGN.md §9.6: package-manager commands carry --ignore-scripts where the tool has it
export function upgradeStep(u: UpgradeStep): string {
  const tool = lockTool(u.path);
  const lock = lockfileText(u.path, u.findings);
  const at = folderText(u.path);
  const name = code(nameKind(u.ecosystem), u.name, "this package");
  const n = val(nameKind(u.ecosystem), u.name);
  const t: Value = u.to === null ? lit("<version>") : val("version", u.to);
  const entry = cmdOrLeftOut(cmd`"${n}": "${t}"`);
  const to = u.to === null ? "the version you picked" : code("version", u.to, "the target version");
  switch (tool) {
    case "npm":
      return npmStep(u, n, t, entry);
    case "pnpm":
      return [
        `For ${lock}, in ${at}:`,
        `${INDENT}- If a \`package.json\` in this workspace lists ${name} itself, run this in that package's folder:`,
        `${COMMAND_INDENT}${cmdOrLeftOut(cmd`pnpm update ${n}@${t} --ignore-scripts`)}`,
        `${INDENT}- If none does, another package pulls ${name} in. Add ${entry} to pnpm's \`overrides\` (in \`pnpm-workspace.yaml\`, or under \`pnpm\` in the root \`package.json\`), then run this in ${at}:`,
        `${COMMAND_INDENT}\`pnpm install --ignore-scripts\``,
      ].join("\n");
    case "yarn":
      return `For ${lock}, in ${at}: add ${entry} to \`resolutions\` in the \`package.json\` there. Then tell the user to run the project's install without scripts, since Yarn's flag for that differs between versions. Don't run it yourself.`;
    case "cargo":
      return `For ${lock}, in ${at}, run:\n${INDENT}${cmdOrLeftOut(cmd`cargo update -p ${n} --precise ${t}`)}`;
    case "go": {
      const v: Value = u.to === null ? t : val("version", u.to.replace(/^v/, ""));
      return [
        `For ${lock}, in ${at}, run these:`,
        `${INDENT}${cmdOrLeftOut(cmd`go get ${n}@v${v}`)}`,
        `${INDENT}\`go mod tidy\``,
      ].join("\n");
    }
    case "uv":
      return [
        `For ${lock}, in ${at}: ask the user before you run this, and run it only if they agree:`,
        `${INDENT}${cmdOrLeftOut(cmd`uv lock --upgrade-package ${n}==${t}`)}`,
        `${INDENT}uv can build a package to read its metadata, this project's own included, and building runs the package's code.`,
      ].join("\n");
    case "pip": {
      const pin = cmd`${n}==${t}`;
      return pin === null
        ? `In ${lock}, change the pin. ${LEFT_OUT}`
        : `In ${lock}, change the pin to ${pin}.`;
    }
    case "other": {
      const from = code("version", u.from, "its current version");
      return `For ${lock}: upgrade ${name} from ${from} to ${to} the way this project manages dependencies. Don't run install scripts.`;
    }
  }
}

const RESOLVE: Partial<Record<LockTool, string>> = {
  npm: "npm ls",
  pnpm: "pnpm why",
  yarn: "yarn why",
  cargo: "cargo tree -i",
  go: "go list -m",
};

// DESIGN.md §9.7: one resolve check per lockfile, which runs no project code
export function resolveCheck(
  ecosystem: string,
  name: string,
  path: string,
  findings: readonly number[],
): string | null {
  const word = RESOLVE[lockTool(path)];
  if (word === undefined) return null;
  const command = cmd`${lit(word)} ${val(nameKind(ecosystem), name)}`;
  const dir = folderOf(path);
  const folder = dir === "" ? "" : code("path", dir, "");
  const leftOut = leftOutCheck(`the \`${word}\` check for ${lockfileText(path, findings)}`);
  if (command === null || (dir !== "" && folder === "")) return leftOut;
  return dir === "" ? command : `In ${folder}: ${command}`;
}
