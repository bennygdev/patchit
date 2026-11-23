import type { AdvisoryRecord, FindingDetail } from "@patchit/core/api/finding-detail";
import { fp } from "./ids.ts";

type Extra = Pick<FindingDetail, "advisories" | "evidence" | "excerpt">;

const lockfiles = { lockfiles: ["pnpm-lock.yaml"] };

function advisory(
  id: string,
  aliases: string[],
  summary: string,
  details: string,
  cvss: string | null,
): AdvisoryRecord {
  return {
    id,
    aliases,
    summary,
    details,
    published: "2026-11-03T18:20:00Z",
    modified: "2026-11-19T10:05:00Z",
    references: [
      { type: "ADVISORY", url: `https://osv.dev/vulnerability/${id}` },
      { type: "WEB", url: "http://old-tracker.example.test/issues/412" },
    ],
    severity: cvss ? [{ type: "CVSS_V3", score: cvss }] : [],
  };
}

// The detail view's extra fields per finding (DESIGN.md §16.11); excerpts are already redacted
export const findingExtras: Record<string, Extra> = {
  [fp.malicious]: {
    advisories: [
      advisory(
        "MAL-2026-1873",
        [],
        "Malicious code in colors-palette-js (npm)",
        "The package runs a postinstall script that reads environment variables and files under ~/.npmrc and ~/.aws, and sends them to a remote host.\n\nAny computer that installed this package should be considered compromised.",
        null,
      ),
    ],
    evidence: lockfiles,
    excerpt: null,
  },
  [fp.kev]: {
    advisories: [
      advisory(
        "GHSA-7m4q-x2fp-c9rw",
        ["CVE-2026-27104"],
        "Path traversal when extracting archives with crafted entry names",
        "extract() joins each entry name to the target folder without checking for ../ segments or absolute paths. A crafted tarball can write files anywhere the process can write.\n\n### Patches\n\nFixed in `2.2.4`: `extract()` now refuses entries that leave the target folder.",
        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H",
      ),
    ],
    evidence: lockfiles,
    excerpt: null,
  },
  [fp.aws]: {
    advisories: [],
    evidence: { redactedMatch: 'accessKeyId: "REDACTED"' },
    excerpt: {
      path: "scripts/seed-staging.ts",
      startLine: 1,
      endLine: 14,
      text: [
        'import { S3Client } from "@aws-sdk/client-s3";',
        'import { seedOrders } from "./seed-data";',
        "",
        "// Seeds the staging bucket with sample orders",
        "const client = new S3Client({",
        '  region: "ap-southeast-1",',
        "  credentials: {",
        "[REDACTED:aws-access-token]",
        "[REDACTED:aws-secret-access-key]",
        "  },",
        "});",
        "",
        'await seedOrders(client, { contact: "[EMAIL]" });',
        "",
      ].join("\n"),
    },
  },
  [fp.fixtureHook]: {
    advisories: [],
    evidence: { redactedMatch: '"api_key": "REDACTED"' },
    excerpt: {
      path: "test/fixtures/payment-webhook.json",
      startLine: 10,
      endLine: 18,
      text: [
        '  "type": "payment_intent.succeeded",',
        '  "livemode": false,',
        '  "data": {',
        '    "object": "payment_intent",',
        "[REDACTED:generic-api-key]",
        '    "amount": 4200,',
        '    "currency": "sgd"',
        "  }",
        "}",
      ].join("\n"),
    },
  },
  [fp.yamlPollution]: {
    advisories: [
      advisory(
        "GHSA-3hv8-w9cq-p5mx",
        ["CVE-2026-11502"],
        "Prototype pollution in merge() through __proto__ keys",
        "merge() copies __proto__ and constructor keys from parsed YAML onto the target object, so a document can add properties to Object.prototype.",
        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N",
      ),
    ],
    evidence: lockfiles,
    excerpt: null,
  },
  [fp.yamlDos]: {
    advisories: [
      advisory(
        "GHSA-q6rj-8f2c-vh4w",
        ["CVE-2026-20771"],
        "Denial of service with deeply nested anchors",
        "Documents with many nested aliases expand exponentially and use all available memory.",
        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L",
      ),
    ],
    evidence: lockfiles,
    excerpt: null,
  },
  [fp.jwt]: {
    advisories: [
      advisory(
        "GHSA-c2mx-5wq7-jj9f",
        ["CVE-2026-9915"],
        "Signature check skipped for tokens with alg none",
        "verify() accepts tokens whose header says alg: none when no algorithm list is passed, so anyone can forge a token.",
        "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N",
      ),
    ],
    evidence: lockfiles,
    excerpt: null,
  },
  [fp.injection]: {
    advisories: [],
    evidence: {
      locations: [
        {
          path: ".github/workflows/release.yml",
          line: 34,
          endLine: 36,
          annotation: "github.event.release.name may expand into attacker-controllable code",
        },
      ],
      docsUrl: "https://docs.zizmor.sh/audits/#template-injection",
    },
    excerpt: {
      path: ".github/workflows/release.yml",
      startLine: 28,
      endLine: 37,
      text: [
        "      - uses: actions/setup-node@v4",
        "        with:",
        "          node-version: 24",
        "      - run: pnpm install --frozen-lockfile",
        "      - name: Announce",
        "        run: |",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
        '          echo "Releasing ${{ github.event.release.name }}"',
        "          ./scripts/announce.sh",
        "      - run: pnpm publish --no-git-checks",
        "",
      ].join("\n"),
    },
  },
  [fp.artipacked]: {
    advisories: [],
    evidence: {
      locations: [
        {
          path: ".github/workflows/release.yml",
          line: 18,
          endLine: 19,
          annotation: "does not set persist-credentials: false",
        },
      ],
      docsUrl: "https://docs.zizmor.sh/audits/#artipacked",
    },
    excerpt: null,
  },
  [fp.unpinned]: {
    advisories: [],
    evidence: {
      locations: [
        {
          path: ".github/workflows/release.yml",
          line: 22,
          endLine: 22,
          annotation: "action is not pinned to a hash (required by blanket policy)",
        },
      ],
      docsUrl: "https://docs.zizmor.sh/audits/#unpinned-uses",
    },
    excerpt: null,
  },
};

// Findings outside the Open tab get a plain record from their own fields
export function fallbackExtra(path: string, kind: string, ruleId: string): Extra {
  if (kind === "secret") {
    return { advisories: [], evidence: { redactedMatch: "REDACTED" }, excerpt: null };
  }
  if (kind === "workflow") {
    return {
      advisories: [],
      evidence: {
        locations: [{ path, line: null, endLine: null, annotation: "" }],
        docsUrl: `https://docs.zizmor.sh/audits/#${ruleId}`,
      },
      excerpt: null,
    };
  }
  return { advisories: [], evidence: lockfiles, excerpt: null };
}
