import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { historyPath, treePath } from "./paths.ts";

describe("treePath", () => {
  test("turns Betterleaks' absolute paths into POSIX paths under the target", () => {
    assert.deepEqual(treePath("/src/app/config/aws.ini", "/src/app", "linux"), {
      path: "config/aws.ini",
      diskPath: "/src/app/config/aws.ini",
    });
    assert.deepEqual(treePath("C:/src/app/config/aws.ini", "C:\\src\\app", "win32"), {
      path: "config/aws.ini",
      diskPath: "C:\\src\\app\\config\\aws.ini",
    });
  });

  test("keeps an archive's inner path", () => {
    assert.equal(treePath("/src/app/a.zip!in/x.txt", "/src/app", "linux")?.path, "a.zip!in/x.txt");
  });

  test("stores NFC but reads the file by its own name", () => {
    const nfd = "cafe\u0301.env";
    const where = treePath(`/src/app/${nfd}`, "/src/app", "linux");
    assert.equal(where?.path, "caf\u00e9.env");
    assert.equal(where?.diskPath, `/src/app/${nfd}`);
  });

  test("drops paths outside the target, relative ones and ones it can't store", () => {
    const target = "/src/app";
    for (const file of [
      "/src/app",
      "/src/apple/x.js",
      "/src/app/../other/x.js",
      "/etc/passwd",
      "app/x.js",
      "",
      "/src/app/a\\b.js",
      "/src/app/x\0.js",
      `/src/app/${"a".repeat(1100)}`,
    ]) {
      assert.equal(treePath(file, target, "linux"), null, file);
    }
    assert.equal(treePath("D:/src/app/x.js", "C:\\src\\app", "win32"), null);
  });
});

describe("historyPath", () => {
  test("takes repository-relative POSIX paths only", () => {
    assert.equal(historyPath("config/aws.ini"), "config/aws.ini");
    for (const file of ["/etc/passwd", "../x", "a/../b", "C:/x", "a\\b", "", "a//b"]) {
      assert.equal(historyPath(file), null, file);
    }
  });
});
