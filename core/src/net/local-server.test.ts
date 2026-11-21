import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createNet } from "./client.ts";
import { NetError } from "./errors.ts";
import { startRealTimer } from "./life.ts";
import { AI_MAX_BYTES, type NetRule } from "./purposes.ts";
import { send } from "./send.ts";
import { settlesSoon } from "./test-fakes.ts";

// Real fetch against 127.0.0.1 servers, so undici's own redirect, abort and stream rules run
const MIB = 1024 * 1024;
const seen: { url: string; headers: IncomingHttpHeaders }[] = [];
let bigBodyFinished: boolean | null = null;
let main: Server;
let other: Server;
let mainOrigin = "";
let otherOrigin = "";

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

before(async () => {
  other = createServer((request, response) => {
    seen.push({ url: request.url ?? "", headers: request.headers });
    response.end("landed");
  });
  main = createServer((request, response) => {
    seen.push({ url: request.url ?? "", headers: request.headers });
    if (request.url === "/v1/big") {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      let sent = 0;
      const pump = () => {
        while (sent < 64 * MIB) {
          sent += MIB;
          if (!response.write(Buffer.alloc(MIB, 0x61))) return void response.once("drain", pump);
        }
        response.end();
      };
      response.on("close", () => {
        bigBodyFinished = response.writableFinished;
      });
      pump();
    } else if (request.url === "/hop") {
      response.writeHead(302, { location: `${otherOrigin}/landing` }).end();
    } else if (request.url === "/stall-body") {
      response.writeHead(200).write("first");
    } else if (request.url !== "/stall") {
      request.resume();
      response.end("ok");
    }
  });
  mainOrigin = await listen(main);
  otherOrigin = await listen(other);
});

after(() => {
  for (const server of [main, other]) {
    server.closeAllConnections();
    server.close();
  }
});

function compatible() {
  return createNet({
    version: "0.1.0",
    fetch,
    compatibleBaseUrl: () => `${mainOrigin}/v1`,
  }).forPurpose("ai-compatible");
}

function testRule(): NetRule {
  return {
    origins: [mainOrigin],
    redirectTargets: [otherOrigin],
    methods: ["GET"],
    credentials: true,
    timeoutMs: 300,
    maxBytes: MIB,
  };
}

const deps = { fetch, userAgent: "patchit/0.1.0", startTimer: startRealTimer };

test("a real POST goes out with patchit's User-Agent and a fixed-length body", async () => {
  const body = JSON.stringify({ model: "m" });
  const response = await compatible()(`${mainOrigin}/v1/chat/completions`, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-stainless-arch": "x64" },
  });
  assert.equal(await response.text(), "ok");
  const headers = seen.at(-1)?.headers;
  assert.equal(headers?.["user-agent"], "patchit/0.1.0");
  assert.equal(headers?.["x-stainless-arch"], undefined);
  assert.equal(headers?.["content-length"], String(body.length));
});

test("a real chunked body is stopped at the cap and the connection dropped", async () => {
  const response = await compatible()(`${mainOrigin}/v1/big`);
  await assert.rejects(
    response.arrayBuffer(),
    (error) => error instanceof NetError && error.code === "too_large",
  );
  for (let wait = 0; bigBodyFinished === null && wait < 50; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(bigBodyFinished, false, `the server never sent all of it (cap ${AI_MAX_BYTES})`);
});

test("undici's manual redirect is followed by hand, without the token on another origin", async () => {
  const init = { headers: { authorization: "Bearer test-token", accept: "text/plain" } };
  const response = await send("test", testRule(), `${mainOrigin}/hop`, init, deps);
  assert.equal(await response.text(), "landed");
  const landing = seen.at(-1);
  assert.equal(landing?.url, "/landing");
  assert.equal(landing?.headers.authorization, undefined);
  assert.equal(landing?.headers.accept, "text/plain");
});

test("real timers time out a stalled answer and a stalled body", async () => {
  await assert.rejects(
    settlesSoon(send("test", testRule(), `${mainOrigin}/stall`, undefined, deps)),
    (error) => error instanceof NetError && error.code === "timeout",
  );
  const response = await send("test", testRule(), `${mainOrigin}/stall-body`, undefined, deps);
  await assert.rejects(
    settlesSoon(response.text()),
    (error) => error instanceof NetError && error.code === "timeout",
  );
});
