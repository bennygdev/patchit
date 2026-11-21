// A stand-in scanner for the runner's tests: node runs it, and each mode exercises one rule.
import { spawn } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";

const [mode = "", ...rest] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleeper = (ms) => ["-e", `setTimeout(() => {}, ${ms})`];

switch (mode) {
  case "env": {
    const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
    const tmp = process.env.TMPDIR ?? process.env.TEMP ?? "";
    const report = {
      env: process.env,
      cwd: process.cwd(),
      cwdEntries: readdirSync("."),
      homeEntries: readdirSync(home),
      tmpEntries: readdirSync(tmp),
    };
    process.stdout.write(JSON.stringify(report));
    break;
  }
  case "args":
    process.stdout.write(JSON.stringify(rest));
    break;
  case "stdin": {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    process.stdout.write(Buffer.concat(chunks).toString("base64"));
    break;
  }
  case "flood": {
    const stream = rest[0] === "stderr" ? process.stderr : process.stdout;
    stream.write(Buffer.alloc(Number(rest[1]), 0x61));
    await sleep(60_000);
    break;
  }
  case "tree": {
    // On Windows a detached grandchild escapes node's job, so only a tree kill reaches it.
    const grandchild = spawn(process.execPath, sleeper(60_000), {
      detached: process.platform === "win32",
      stdio: "ignore",
      windowsHide: true,
    });
    writeFileSync(rest[0], JSON.stringify({ child: process.pid, grandchild: grandchild.pid }));
    await sleep(60_000);
    break;
  }
  case "escape":
    // Detached, it leaves the process group (POSIX) and node's kill-on-exit job (Windows).
    spawn(process.execPath, sleeper(Number(rest[0])), {
      cwd: rest[1],
      detached: true,
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: true,
    }).unref();
    break;
  case "report":
    writeFileSync(rest[0], Buffer.alloc(Number(rest[1]), 0x5b));
    process.exitCode = Number(rest[2] ?? 0);
    break;
  case "exit":
    process.stdout.write(rest[1] ?? "");
    process.stderr.write(rest[2] ?? "");
    process.exitCode = Number(rest[0]);
    break;
  default:
    process.exitCode = 99;
}
