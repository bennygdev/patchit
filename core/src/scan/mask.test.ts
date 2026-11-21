import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { credentialUrl, fakeSecret } from "../../test/fixtures/secrets.ts";
import { maskLine } from "./mask.ts";

// Built from parts, so this file holds no line shaped like a URL with credentials
const MASKED = "[REDACTED:url-credentials]";

describe("maskLine", () => {
  test("emails, IPv4 and IPv6 addresses, and URL credentials", () => {
    const cases: [string, string][] = [
      ["mail ops@example.co.uk now", "mail [EMAIL] now"],
      ["host 192.168.10.254:8080", "host [IP]:8080"],
      ["dns 2001:db8::8a2e:370:7334 and ::1", "dns [IP] and [IP]"],
      ["full fe80:0:0:0:200:f8ff:fe21:67cf.", "full [IP]."],
      ["mapped ::ffff:192.0.2.1 and ::FFFF:10.0.0.1:80", "mapped [IP] and [IP]:80"],
      ["v4 tail 64:ff9b::198.51.100.7.", "v4 tail [IP]."],
      [
        credentialUrl("https", "user", "p@ss", "db.example.com/x"),
        `https://${MASKED}@db.example.com/x`,
      ],
      [
        fakeSecret("git+ssh://git", "@github.com/o/r.git"),
        `git+ssh://${MASKED}@github.com/o/r.git`,
      ],
    ];
    for (const [input, expected] of cases) assert.equal(maskLine(input), expected, input);
  });

  test("versions, actions, scopes, times and code are left alone", () => {
    const kept = [
      "uses: actions/checkout@v4.2.1",
      "npm i @scope/pkg@1.2.3",
      "version 1.2.3 and 1.2.3.4.5",
      "at 12:30:45",
      "std::vector<int> v; let x :: Int",
      "999.1.2.3 isn't an address",
    ];
    for (const line of kept) assert.equal(maskLine(line), line, line);
  });
});
