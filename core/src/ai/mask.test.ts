import assert from "node:assert/strict";
import { test } from "node:test";
import { maskRepoText } from "./mask.ts";

test("masks emails, IP addresses and URL credentials", () => {
  const cases: [string, string][] = [
    ["mail dev.lead+ci@example.co.uk now", "mail [EMAIL] now"],
    ['host = "10.20.30.40";', 'host = "[IP]";'],
    ["peer 2001:db8::8a2e:370:7334 up", "peer [IP] up"],
    ["link fe80::1 and ::1", "link [IP] and [IP]"],
    ["v4 in v6 ::ffff:192.0.2.1", "v4 in v6 [IP]"],
    [
      "git clone https://deploy:hunter2@git.example.com/r.git",
      "git clone https://[REDACTED:url-credentials]@git.example.com/r.git",
    ],
    [
      "remote ssh://token123@host.example/x",
      "remote ssh://[REDACTED:url-credentials]@host.example/x",
    ],
  ];
  for (const [input, want] of cases) assert.equal(maskRepoText(input), want, input);
});

test("leaves times, versions, MAC addresses and code alone", () => {
  for (const text of [
    "at 12:30:45",
    "version 1.2.3",
    "mac 00:1a:2b:3c:4d:5e",
    "std::vector<int> v;",
    "import x from '@scope/pkg';",
    "999.1.1.1 isn't an address",
  ]) {
    assert.equal(maskRepoText(text), text, text);
  }
});
