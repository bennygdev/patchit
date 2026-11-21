import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_PORT, parseStartOptions, proxyWarning } from "./options.ts";

describe("start options", () => {
  test("default to npx on 127.0.0.1:7824", () => {
    assert.deepEqual(parseStartOptions([], {}), {
      ok: true,
      options: { mode: "npx", host: "127.0.0.1", port: DEFAULT_PORT, open: false },
    });
  });

  test("bind 0.0.0.0 inside Docker, on PATCHIT_PORT", () => {
    const parsed = parseStartOptions([], { PATCHIT_MODE: "docker", PATCHIT_PORT: "8100" });
    assert.deepEqual(parsed, {
      ok: true,
      options: { mode: "docker", host: "0.0.0.0", port: 8100, open: false },
    });
  });

  test("take --port in both spellings, ahead of PATCHIT_PORT", () => {
    for (const argv of [["--port", "9000"], ["--port=9000"]]) {
      const parsed = parseStartOptions(argv, { PATCHIT_PORT: "8100" });
      assert.ok(parsed.ok);
      assert.equal(parsed.options.port, 9000);
    }
  });

  test("refuse ports outside 1024 to 65535 and anything that isn't a number", () => {
    for (const port of ["0", "80", "1023", "65536", "7824x", "-1", " 7824", "0x1e90", ""]) {
      assert.equal(parseStartOptions(["--port", port], {}).ok, false, port);
    }
  });

  test("refuse any other address, and any address in Docker", () => {
    for (const host of ["0.0.0.0", "::", "192.168.1.10", "localhost"]) {
      assert.equal(parseStartOptions(["--host", host], {}).ok, false, host);
    }
    assert.equal(parseStartOptions(["--host", "127.0.0.1"], {}).ok, true);
    const npx = parseStartOptions(["--host", "0.0.0.0"], {});
    assert.ok(!npx.ok);
    assert.match(npx.message, /127\.0\.0\.1 only/);
    for (const host of ["127.0.0.1", "0.0.0.0"]) {
      const docker = parseStartOptions(["--host", host], { PATCHIT_MODE: "docker" });
      assert.ok(!docker.ok, host);
      // Inside the container it binds every interface; docker run publishes it on loopback
      assert.match(docker.message, /all the container's interfaces/);
      assert.match(docker.message, /-p 127\.0\.0\.1:<port>:<port>/);
    }
  });

  test("take --open in npx only, as a plain flag", () => {
    const parsed = parseStartOptions(["--open", "--port", "7900"], {});
    assert.ok(parsed.ok);
    assert.equal(parsed.options.open, true);
    assert.equal(parsed.options.port, 7900);
    for (const argv of [["--open=yes"], ["--no-open"], ["--open", "now"]]) {
      assert.equal(parseStartOptions(argv, {}).ok, false, argv.join(" "));
    }
    const docker = parseStartOptions(["--open"], { PATCHIT_MODE: "docker" });
    assert.ok(!docker.ok);
    assert.match(docker.message, /container log/);
  });

  test("refuse unknown options, stray arguments and unknown modes", () => {
    assert.equal(parseStartOptions(["--open-lan"], {}).ok, false);
    assert.equal(parseStartOptions(["-o"], {}).ok, false);
    assert.equal(parseStartOptions(["serve"], {}).ok, false);
    assert.equal(parseStartOptions([], { PATCHIT_MODE: "server" }).ok, false);
  });
});

describe("the env proxy warning", () => {
  test("shows when Node is told to use HTTP_PROXY", () => {
    assert.equal(proxyWarning({}, []), null);
    assert.equal(proxyWarning({ NODE_USE_ENV_PROXY: "" }, []), null);
    assert.match(proxyWarning({ NODE_USE_ENV_PROXY: "1" }, []) ?? "", /HTTP_PROXY/);
    assert.notEqual(
      proxyWarning({ NODE_OPTIONS: "--max-old-space-size=4096 --use-env-proxy" }, []),
      null,
    );
    assert.notEqual(proxyWarning({}, ["--use-env-proxy"]), null);
  });
});
