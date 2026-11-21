import { failure, type GithubFailure, MESSAGES } from "./failures.ts";
import { apiUrl, isOwner, isRef, isRepoName } from "./names.ts";
import { JSON_MEDIA, type Rest } from "./rest.ts";

export type Tarball = { readonly ok: true; readonly body: ReadableStream<Uint8Array> };

// DESIGN.md §6.1: the github-tarball purpose follows GitHub's 302 to codeload without the token.
// Only the body comes back: the short-lived link itself is a credential and never leaves here.
export async function openTarball(
  rest: Rest,
  owner: string,
  name: string,
  ref: string,
): Promise<Tarball | GithubFailure> {
  if (!isOwner(owner) || !isRepoName(name) || !isRef(ref)) {
    return failure("invalid_name", MESSAGES.invalidName);
  }
  const got = await rest.get(
    apiUrl(["repos", owner, name, "tarball", ...ref.split("/")]),
    JSON_MEDIA,
  );
  if (!got.ok) return got;
  const { body } = got.response;
  if (body === null) return failure("upstream", MESSAGES.shape);
  return { ok: true, body };
}
