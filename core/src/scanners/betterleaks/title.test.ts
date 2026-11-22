import assert from "node:assert/strict";
import { test } from "node:test";
import { secretTitle } from "./title.ts";

const cases: [string, string, string][] = [
  [
    "Uncovered a GitHub Personal Access Token, potentially leading to unauthorized repository access and sensitive content exposure.",
    "github-pat",
    "GitHub personal access token",
  ],
  [
    "Identified an AWS access key ID paired with a secret access key, which together can provide full access to AWS services.",
    "aws-access-token",
    "AWS access key ID",
  ],
  [
    "Detected a Generic API Key, potentially exposing access to various services.",
    "generic-api-key",
    "Generic API key",
  ],
  [
    "Discovered a potential Alibaba Cloud Secret Key, potentially allowing unauthorized operations.",
    "alibaba-secret-key",
    "Alibaba Cloud secret key",
  ],
  [
    "Found a pattern resembling a Codecov Access Token, posing a risk.",
    "codecov-access-token",
    "Codecov access token",
  ],
  ["Pinterest access token.", "pinterest-access-token", "Pinterest access token"],
  [
    "Zoho OAuth client ID, used as a component of the zoho-client-secret.1 composite rule.",
    "zoho-client-id.1",
    "Zoho OAuth client ID",
  ],
  [
    "Highnote secret API key for the live environment.",
    "highnote-secret-live-key",
    "Highnote secret API key",
  ],
  [
    "Detected a GitHub Fine-Grained Personal Access Token, risking access.",
    "github-fine-grained-pat",
    "GitHub fine-grained personal access token",
  ],
  [
    "Identified a GitLab Personal Access Token (routable, versioned), risking access.",
    "gitlab-pat-routable-versioned",
    "GitLab personal access token",
  ],
  ["npm access token, which may publish packages.", "npm-access-token", "npm access token"],
  [
    "Stability AI API Key, which may expose AI image generation.",
    "stability-ai-api-key",
    "Stability AI API key",
  ],
];

test("names what leaked from the rule's description", () => {
  for (const [description, ruleId, title] of cases) {
    assert.equal(secretTitle(description, ruleId), title, description);
  }
});

test("falls back to the rule ID in words when the description isn't a name", () => {
  assert.equal(
    secretTitle("Sourcegraph is a code search and navigation engine.", "sourcegraph-access-token"),
    "Sourcegraph access token",
  );
  assert.equal(secretTitle("", "github-pat"), "GitHub personal access token");
  assert.equal(
    secretTitle("Detected a Password.", "generic-credential-uri"),
    "Generic credential URI",
  );
  assert.equal(secretTitle("x", "aws-access-token.2"), "AWS access token");
});

test("keeps a rule ID it can't split", () => {
  assert.equal(secretTitle("", "---"), "---");
});
