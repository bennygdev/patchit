import Anthropic, { APIError } from "@anthropic-ai/sdk";
import { z } from "zod";
import {
  type Adapter,
  type CallRequest,
  type CallResult,
  categoryOf,
  failureForStatus,
  failureOfResult,
  listedModel,
  MAX_MODELS,
  type ModelsResult,
  resultForThrown,
} from "./call.ts";
import { OUTPUT_JSON_SCHEMA } from "./output.ts";
import { ANTHROPIC_HEADERS, sdkFetch } from "./sdk-fetch.ts";

// DESIGN.md §10.2 (defaults): current models think by default, and thinking counts toward the cap
export const ANTHROPIC_MAX_TOKENS = 8192;
export const ANTHROPIC_EFFORT = "low";

export type AnthropicOptions = {
  readonly fetch: typeof fetch;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly now: () => Date;
};

// Only what is read from a reply; the SDK's own types aren't checked at run time
const messageReply = z.object({
  stop_reason: z.string().nullable(),
  stop_details: z.object({ category: z.unknown().optional() }).nullable().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

const modelEntry = z.object({ id: z.unknown(), display_name: z.unknown().optional() });

// DESIGN.md §10.2: key, address and fetch always explicit; no retries, logs or telemetry
function clientOf(o: AnthropicOptions): Anthropic {
  return new Anthropic({
    apiKey: o.apiKey,
    baseURL: o.baseUrl,
    webhookKey: null,
    fetch: sdkFetch(o.fetch, ANTHROPIC_HEADERS),
    maxRetries: 0,
    timeout: o.timeoutMs,
    logLevel: "off",
    openTelemetry: false,
  });
}

// DESIGN.md §10.9: a refusal comes back as HTTP 200 with stop_reason "refusal"
export function readMessage(raw: unknown): CallResult {
  const parsed = messageReply.safeParse(raw);
  if (!parsed.success) return { kind: "unusable" };
  const { stop_reason: stop, stop_details: details, content } = parsed.data;
  if (stop === "refusal") {
    return { kind: "declined", category: categoryOf(details?.category), stopsPass: false };
  }
  if (stop === "max_tokens" || stop === "model_context_window_exceeded") return { kind: "cut_off" };
  if (stop !== "end_turn" && stop !== "stop_sequence") return { kind: "unusable" };
  const text = content.flatMap((b) => (b.type === "text" && b.text !== undefined ? [b.text] : []));
  return text.length === 0 ? { kind: "unusable" } : { kind: "reply", text: text.join("") };
}

export function anthropicAdapter(o: AnthropicOptions): Adapter {
  const client = clientOf(o);
  const fail = (error: unknown, signal?: AbortSignal): CallResult => {
    if (error instanceof APIError && typeof error.status === "number" && signal?.aborted !== true) {
      const status = { status: error.status, headers: error.headers, code: error.errorCode };
      return { kind: "failed", failure: failureForStatus(status, o.now()) };
    }
    return resultForThrown(error, signal);
  };

  const call = async (request: CallRequest): Promise<CallResult> => {
    try {
      // DESIGN.md §1.2, §10.2: one tool-less call; no tools, no sampling parameters
      const message = await client.messages.create(
        {
          model: request.model,
          max_tokens: ANTHROPIC_MAX_TOKENS,
          system: request.system,
          messages: [{ role: "user", content: request.payload }],
          output_config: {
            effort: ANTHROPIC_EFFORT,
            format: { type: "json_schema", schema: OUTPUT_JSON_SCHEMA },
          },
        },
        { signal: request.signal },
      );
      return readMessage(message);
    } catch (error) {
      return fail(error, request.signal);
    }
  };

  const listModels = async (signal?: AbortSignal): Promise<ModelsResult> => {
    const models: { id: string; name: string }[] = [];
    try {
      for await (const raw of client.models.list({ limit: 100 }, { signal })) {
        const entry = modelEntry.safeParse(raw);
        const model = entry.success ? listedModel(entry.data.id, entry.data.display_name) : null;
        if (model !== null) models.push(model);
        if (models.length >= MAX_MODELS) break;
      }
    } catch (error) {
      return { ok: false, failure: failureOfResult(fail(error, signal)) };
    }
    return { ok: true, models };
  };

  return { call, listModels };
}
