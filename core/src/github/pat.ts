import { z } from "zod";
import type { GithubAuth, TokenSource } from "./auth.ts";
import { failure, type GithubFailure, MESSAGES } from "./failures.ts";
import { apiUrl } from "./names.ts";
import { getUser } from "./repos.ts";
import { createRest } from "./rest.ts";
import { TOKEN_PATTERN } from "./token.ts";

export type PatDeps = {
  readonly apiFetch: typeof fetch;
  readonly auth: GithubAuth;
  readonly now: () => number;
};

const NOT_A_TOKEN = "That isn't a GitHub token. Paste a fine-grained personal access token.";

// DESIGN.md §11.4: checked with GET /user and the repository list before it's stored
export async function connectWithPat(
  deps: PatDeps,
  value: string,
): Promise<{ ok: true; login: string } | GithubFailure> {
  const token = value.trim();
  if (!TOKEN_PATTERN.test(token)) return failure("token_rejected", NOT_A_TOKEN);
  if (!(await deps.auth.canStore())) return failure("store_unavailable", MESSAGES.storeUnavailable);
  const fixed: TokenSource = {
    accessToken: async () => ({ ok: true, token, kind: "pat" }),
    afterUnauthorized: async () => failure("token_rejected", MESSAGES.rejected),
  };
  const rest = createRest(deps.apiFetch, fixed, deps.now);
  const user = await getUser(rest);
  if (!user.ok) return user;
  const repos = await rest.getJson(
    apiUrl(["user", "repos"], { per_page: "1" }),
    z.array(z.unknown()),
  );
  if (!repos.ok) return repos;
  const saved = await deps.auth.savePat(token);
  return saved.ok ? { ok: true, login: user.user.login } : saved;
}
