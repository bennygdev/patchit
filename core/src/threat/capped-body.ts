import { fail, ok, type Result } from "./result.ts";

// The network client caps downloads too; this keeps the module safe with any injected fetch
export async function readCappedBody(
  response: Response,
  maxBytes: number,
): Promise<Result<Uint8Array>> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return fail(`the download is larger than the ${maxBytes}-byte cap`);
  }
  if (response.body === null) return ok(new Uint8Array(0));
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return fail(`the download is larger than the ${maxBytes}-byte cap`);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return ok(body);
}
