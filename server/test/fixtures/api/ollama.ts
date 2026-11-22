// A stand-in for a local Ollama's OpenAI-compatible endpoints, behind the real net client
export const OLLAMA_ORIGIN = "http://127.0.0.1:11434";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export type FakeOllama = {
  readonly handles: (url: URL) => boolean;
  readonly answer: (request: Request) => Promise<Response>;
  // The user messages sent: each is the exact payload patchit showed in the preview
  readonly sent: string[];
  falsePositive: boolean;
  // How chat calls answer: a valid explanation, an answer in the wrong form, or a 429
  reply: "explain" | "invalid" | "limited";
};

const refsOf = (payload: string): string[] => {
  const parsed: unknown = JSON.parse(payload);
  if (typeof parsed !== "object" || parsed === null || !("findings" in parsed)) return [];
  const findings = parsed.findings;
  if (!Array.isArray(findings)) return [];
  return findings.flatMap((f: unknown) =>
    typeof f === "object" && f !== null && "ref" in f && typeof f.ref === "string" ? [f.ref] : [],
  );
};

const explanationOf = (payload: string, falsePositive: boolean): string =>
  JSON.stringify({
    summary: "An old package with a known flaw.",
    findings: refsOf(payload).map((ref) => ({
      ref,
      risk: "An attacker could send a crafted value.",
      exploitability: "possible",
      likelyFalsePositive: falsePositive,
      reason: falsePositive ? "The value is a documented placeholder." : "",
    })),
    fixNotes: "Upgrade the package.",
    confidence: "medium",
  });

export function fakeOllama(): FakeOllama {
  const fake: FakeOllama = {
    sent: [],
    falsePositive: false,
    reply: "explain",
    handles: (url) => url.origin === OLLAMA_ORIGIN,
    async answer(request) {
      const url = new URL(request.url);
      if (url.pathname === "/v1/models") {
        return json(200, {
          object: "list",
          data: [{ id: "qwen3.5:9b", object: "model", created: 1, owned_by: "library" }],
        });
      }
      const body = JSON.parse(await request.text()) as {
        messages: { role: string; content: string }[];
      };
      const payload = body.messages.find((m) => m.role === "user")?.content ?? "{}";
      fake.sent.push(payload);
      if (fake.reply === "limited") return json(429, { error: { message: "slow down" } });
      const content =
        fake.reply === "invalid" ? "not json" : explanationOf(payload, fake.falsePositive);
      return json(200, {
        id: "chatcmpl-test",
        object: "chat.completion",
        created: 1_790_000_000,
        model: "qwen3.5:9b",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content, refusal: null },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      });
    },
  };
  return fake;
}
