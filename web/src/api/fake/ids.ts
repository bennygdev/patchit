// Fingerprints and unit IDs are real SHA-256 values of the arrays below (DESIGN.md §3.2, §3.12)
export const repoIds = {
  checkout: "6acab32a-9a1c-4f01-b754-62db46c29f61",
  invoices: "93fc78e5-003b-4f04-b4c2-9e3475437a1a",
  tokens: "2edaf7ab-9475-4aff-8276-1323d745b3b7",
} as const;

export const scanIds = {
  checkoutLatest: "aea969c0-9533-454e-807d-d124fe97399d",
  checkoutPrevious: "b2ab31f6-f27d-444a-8d42-e16d001df5d1",
  checkoutFailed: "c3b1044f-593d-4f44-9c62-9911d667b254",
  checkoutCancelled: "f6f23707-9609-4ddf-a46f-8090864fcfb9",
  checkoutFirst: "47f5759c-80f2-44c1-9f27-2619a07b6a8a",
  invoicesLatest: "e30d3b2b-2eb8-4b3a-b874-0b0c79cca283",
  tokensLatest: "9734d677-a69c-4d51-9319-188537662cd0",
} as const;

export const ignoreIds = {
  imgResize: "6922167c-1684-4027-a04b-47208197df4d",
  debugColors: "5b41905d-76c4-4f49-bec7-90922a9ca854",
} as const;

export const fp = {
  // package: ["package", "npm", <name>, <version>, "pnpm-lock.yaml", <primaryId>]
  malicious: "05020ffb2e21da9ec30669c2fffa7b992db74d02215cc70dd016ad63e33d80eb",
  kev: "02793f88d0b30b6d4252efb3e6af2ace7281280658c7a46f54d46f51b2c75e72",
  yamlPollution: "b579b61ac8c8202c340704f3bb2177235a676a68a578028154fb700991039aac",
  yamlDos: "2acd2be629669fc3ef55c071a8ef414f596442e97ea8a6feed2a0a7018734b1f",
  jwt: "b7523ca63651f4f98be84c3b077e48c52b6146fbce885bac9a3fe1e93f85c6f1",
  imgResize: "bd040fb4cb506e0091c9b634e0584d7599344597cc30e12590b1186f7761ebdf",
  debugColors: "cf7cd51eab7fa3183acf7228d2df691f07352e55667f2e7f9b3e453ba33ac6bc",
  redirects: "6c0fece25ec8b38ac443b638b07e4616db687a376ce0d0c6fd0a03f6948b3b0b",
  // secret: ["secret", <rule>, <path>, <redacted match>, "0"]
  awsKey: "38cf040f4046892e7c7fe9bd8d4a846a69edd2dee9de9bd2ff30aa73a25fc7d7",
  slackHook: "e56fb32267627f02e0ec5dcba4a9f35e43301ed13aa9739bde230354a462d545",
  fixtureKey: "a2ba1dfb2bebb7e3aef2c5d7854791b376f274bf899c8bd477e7a2d2e0d33e14",
  // workflow: ["workflow", <rule>, <path>, <anchor>]
  injection: "b89031338579ee87c74dbb71f789334c1d30a17532777c5f490c2fee1ef625aa",
  artipacked: "03e7f8461126923eb5c70ce9f8452a794d0515bcdf2be564f4a278d7d6b700ed",
  unpinned: "a4af52da118d1183884059c6c7e02141b2213aa646d1c65731b665b6733ed798",
  permissions: "4c92028bb548d08ca2469521620e782062f6707c9787cb91666604305413f84f",
  triggers: "da1413e48cd246fc3a6b759b3085fdf61199125a29ffc18edee335e0dae01940",
} as const;

export const units = {
  malicious: { id: "b043f9f143254c55", key: "package:npm:colors-palette-js@3.0.1" },
  kev: { id: "05d25480b2d4bb64", key: "package:npm:tar-stream-lite@2.2.0" },
  awsKey: { id: "6f72b85de05ae695", key: "file:scripts/seed-staging.ts" },
  fixture: { id: "b5c5bb4d6c4ea198", key: "file:test/fixtures/payment-webhook.json" },
  yaml: { id: "f11c44320d5e984c", key: "package:npm:yaml-deep-merge@1.4.2" },
  release: { id: "d3df90c45daec047", key: "file:.github/workflows/release.yml" },
  jwt: { id: "f210453063324547", key: "package:npm:jwt-lite@0.9.1" },
  imgResize: { id: "9b391e82919fafae", key: "package:npm:img-resize-core@4.0.2" },
  debugColors: { id: "efc3662d91081c85", key: "package:npm:debug-colors@1.2.0" },
  docs: { id: "8963eb02af2def65", key: "file:docs/integrations.md" },
  ci: { id: "3b3fce476bc860b6", key: "file:.github/workflows/ci.yml" },
  preview: { id: "1708e00c12767d8b", key: "file:.github/workflows/preview.yml" },
  redirects: { id: "995e460570a83279", key: "package:npm:follow-redirect-lite@1.15.4" },
} as const;

export const commits = {
  latest: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090",
  previous: "9a8b7c6d5e4f30211f0e9d8c7b6a5948372615a0",
  first: "1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e",
  releasePin: "49933ea5288caeca8642d1e84afbd3f7d6820020",
} as const;
