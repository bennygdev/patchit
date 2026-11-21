import type { RunMode } from "../../../src/api/common.ts";
import { createNet } from "../../../src/net/client.ts";
import type { NetPurpose } from "../../../src/net/purposes.ts";

// Fake AI providers behind the real allowlisted client: every request the SDKs make is kept
export type Seen = {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
};

export type Answer = Response | ((seen: Seen) => Response | Promise<Response>);

export type FakeProvider = {
  readonly seen: Seen[];
  readonly answers: Answer[];
  readonly fetchFor: (purpose: NetPurpose) => typeof fetch;
  maxInFlight: number;
  // Holds every answer until release() is called, to catch a second call made meanwhile
  hold: boolean;
  release: () => void;
};

export type FakeOptions = {
  readonly mode?: RunMode;
  readonly compatibleBaseUrl?: string | null;
  readonly ollamaBaseUrl?: string | null;
};

export function fakeProvider(answers: Answer[] = [], o: FakeOptions = {}): FakeProvider {
  let inFlight = 0;
  const held: (() => void)[] = [];
  const fake: FakeProvider = {
    seen: [],
    answers,
    maxInFlight: 0,
    hold: false,
    release: () => {
      for (const go of held.splice(0)) go();
    },
    fetchFor: (purpose) => net.forPurpose(purpose),
  };
  const transport: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const seen: Seen = {
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.method === "GET" ? "" : await request.text(),
    };
    fake.seen.push(seen);
    inFlight++;
    fake.maxInFlight = Math.max(fake.maxInFlight, inFlight);
    try {
      if (fake.hold) await new Promise<void>((go) => held.push(go));
      const next = fake.answers.shift();
      if (next === undefined) return json(500, { error: { message: "no answer scripted" } });
      return typeof next === "function" ? await next(seen) : next;
    } finally {
      inFlight--;
    }
  };
  const net = createNet({
    version: "0.1.0",
    fetch: transport,
    mode: o.mode ?? "npx",
    compatibleBaseUrl: () => o.compatibleBaseUrl ?? null,
    ollamaBaseUrl: () => o.ollamaBaseUrl ?? "http://127.0.0.1:11434/v1/",
  });
  return fake;
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function anthropicMessage(
  text: string,
  o: { stop?: string; model?: string; details?: unknown } = {},
): Response {
  return json(200, {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: o.model ?? "claude-haiku-5-5",
    content: text === "" ? [] : [{ type: "text", text }],
    stop_reason: o.stop ?? "end_turn",
    stop_sequence: null,
    stop_details: o.details ?? null,
    usage: { input_tokens: 10, output_tokens: 10 },
  });
}

export function anthropicRefusal(category: string | null, model = "claude-haiku-5-5"): Response {
  return anthropicMessage("", {
    stop: "refusal",
    model,
    details: { type: "refusal", category, explanation: null },
  });
}

export function completion(
  content: string | null,
  o: { finish?: string; refusal?: string | null } = {},
): Response {
  return json(200, {
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 1_790_000_000,
    model: "test-model",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content, refusal: o.refusal ?? null },
        finish_reason: o.finish ?? "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  });
}

// A reply that passes the output schema, explaining every ref given
export function validReply(refs: readonly string[], falsePositive: readonly string[] = []): string {
  return JSON.stringify({
    summary: "An old package with a known flaw.",
    findings: refs.map((ref) => ({
      ref,
      risk: "An attacker could send a crafted value.",
      exploitability: "possible",
      likelyFalsePositive: falsePositive.includes(ref),
      reason: falsePositive.includes(ref) ? "The flagged value is a documented placeholder." : "",
    })),
    fixNotes: "Upgrading changes nothing else.",
    confidence: "medium",
  });
}
