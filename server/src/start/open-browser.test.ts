import assert from "node:assert/strict";
import type { SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, test } from "node:test";
import { newSecret } from "../http/secrets.ts";
import { browserCommand, type Launch, openInBrowser } from "./open-browser.ts";

class FakeChild extends EventEmitter {
  unrefs = 0;
  unref(): void {
    this.unrefs += 1;
  }
}

type Call = { command: string; args: string[]; options: SpawnOptions };

function fakeLaunch(outcome: "spawn" | "error" | "throw") {
  const calls: Call[] = [];
  const child = new FakeChild();
  const launch: Launch = (command, args, options) => {
    calls.push({ command, args, options });
    if (outcome === "throw") throw new Error("EACCES");
    queueMicrotask(() =>
      outcome === "spawn" ? child.emit("spawn") : child.emit("error", new Error("ENOENT")),
    );
    return child;
  };
  return { calls, child, launch };
}

const link = () => `http://127.0.0.1:7824/?token=${newSecret()}`;

describe("opening the launch link", () => {
  test("picks each platform's opener, and nothing elsewhere", () => {
    assert.equal(browserCommand("win32", { SystemRoot: "D:\\Win" }), "D:\\Win\\explorer.exe");
    assert.equal(browserCommand("win32", {}), "C:\\Windows\\explorer.exe");
    assert.equal(browserCommand("darwin", {}), "/usr/bin/open");
    assert.equal(browserCommand("linux", {}), "xdg-open");
    assert.equal(browserCommand("freebsd", {}), null);
  });

  test("passes the link as one argument, with no shell, and lets the opener go", async () => {
    const url = link();
    const fake = fakeLaunch("spawn");
    const opened = await openInBrowser({ url, platform: "win32", env: {}, launch: fake.launch });
    assert.deepEqual(opened, { ok: true });
    assert.equal(fake.calls.length, 1);
    assert.deepEqual(fake.calls[0]?.args, [url]);
    assert.equal(fake.calls[0]?.options.shell, false);
    assert.equal(fake.calls[0]?.options.stdio, "ignore");
    assert.equal(fake.child.unrefs, 1);
  });

  test("turns a missing opener or a failed start into a message", async () => {
    for (const outcome of ["error", "throw"] as const) {
      const fake = fakeLaunch(outcome);
      const opened = await openInBrowser({
        url: link(),
        platform: "linux",
        env: {},
        launch: fake.launch,
      });
      assert.equal(opened.ok, false, outcome);
      if (!opened.ok) assert.match(opened.message, /Open the link above/);
    }
  });

  test("hands the OS nothing but patchit's own launch link", async () => {
    const hostile = [
      "file:///C:/Windows/System32/calc.exe",
      "http://example.com/?token=x",
      `${link()} --new-window`,
      `http://127.0.0.1:7824/?token=${"a".repeat(42)}&x=1`,
      `http://localhost:7824/?token=${newSecret()}`,
    ];
    for (const url of hostile) {
      const fake = fakeLaunch("spawn");
      const opened = await openInBrowser({ url, platform: "darwin", env: {}, launch: fake.launch });
      assert.equal(opened.ok, false, url);
      assert.equal(fake.calls.length, 0, url);
    }
    const none = fakeLaunch("spawn");
    const opened = await openInBrowser({
      url: link(),
      platform: "aix",
      env: {},
      launch: none.launch,
    });
    assert.equal(opened.ok, false);
    assert.equal(none.calls.length, 0);
  });
});
