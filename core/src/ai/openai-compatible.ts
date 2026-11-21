import OpenAI, { APIError } from "openai";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import { z } from "zod";
import type { ProviderId } from "../api/common.ts";
import {
  type Adapter,
  type CallRequest,
  type CallResult,
  failureForStatus,
  failureOfResult,
  listedModel,
  MAX_MODELS,
  type ModelsResult,
  resultForThrown,
} from "./call.ts";
import { OUTPUT_JSON_SCHEMA, OUTPUT_SCHEMA_NAME } from "./output.ts";
import { BEARER_HEADERS, COMPATIBLE_HEADERS, sdkFetch } from "./sdk-fetch.ts";

// DESIGN.md §10.2 (default)
export const COMPATIBLE_MAX_TOKENS = 2048;
// The SDK refuses to start without a key; this one is never sent (see sdkFetch)
const NO_KEY = "none";

export type JsonModeMemory = Set<string>;

export type CompatibleOptions = {
  readonly provider: ProviderId;
  readonly fetch: typeof fetch;
  readonly apiKey: string | null;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly now: () => Date;
  // DESIGN.md §10.2: the per-install ID, sent to OpenAI only
  readonly safetyIdentifier: string | null;
  readonly jsonMode: JsonModeMemory;
};

const completion = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        message: z.object({
          content: z.string().nullable().optional(),
          refusal: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1),
});

const modelEntry = z.object({ id: z.unknown() });

function clientOf(o: CompatibleOptions): OpenAI {
  return new OpenAI({
    apiKey: o.apiKey ?? NO_KEY,
    adminAPIKey: null,
    organization: null,
    project: null,
    webhookSecret: null,
    baseURL: o.baseUrl,
    fetch: sdkFetch(o.fetch, o.apiKey === null ? COMPATIBLE_HEADERS : BEARER_HEADERS),
    maxRetries: 0,
    timeout: o.timeoutMs,
    logLevel: "off",
  });
}

// DESIGN.md §10.9: a refusal field, or OpenAI's content filter, is a decline
export function readCompletion(raw: unknown): CallResult {
  const parsed = completion.safeParse(raw);
  const choice = parsed.success ? parsed.data.choices[0] : undefined;
  if (choice === undefined) return { kind: "unusable" };
  const refusal = choice.message.refusal;
  if (typeof refusal === "string" && refusal.trim() !== "") {
    return { kind: "declined", category: null, stopsPass: false };
  }
  if (choice.finish_reason === "content_filter") {
    return { kind: "declined", category: "content_filter", stopsPass: false };
  }
  if (choice.finish_reason === "length") return { kind: "cut_off" };
  const content = choice.message.content;
  if (typeof content !== "string" || content.trim() === "") return { kind: "unusable" };
  return { kind: "reply", text: content };
}

function body(o: CompatibleOptions, r: CallRequest, jsonObject: boolean) {
  const params: ChatCompletionCreateParamsNonStreaming = {
    model: r.model,
    messages: [
      { role: "system", content: r.system },
      { role: "user", content: r.payload },
    ],
    response_format: jsonObject
      ? { type: "json_object" }
      : {
          type: "json_schema",
          json_schema: { name: OUTPUT_SCHEMA_NAME, strict: true, schema: OUTPUT_JSON_SCHEMA },
        },
  };
  if (o.provider !== "openai") return { ...params, max_tokens: COMPATIBLE_MAX_TOKENS };
  return {
    ...params,
    max_completion_tokens: COMPATIBLE_MAX_TOKENS,
    store: false,
    ...(o.safetyIdentifier === null ? {} : { safety_identifier: o.safetyIdentifier }),
  };
}

export function compatibleAdapter(o: CompatibleOptions): Adapter {
  const client = clientOf(o);
  const fail = (error: unknown, signal?: AbortSignal): CallResult => {
    if (signal?.aborted !== true && error instanceof APIError && typeof error.status === "number") {
      // DESIGN.md §10.9: cyber_policy stops the automatic pass; repeated hits can revoke access
      if (error.code === "cyber_policy") {
        return { kind: "declined", category: "cyber_policy", stopsPass: true };
      }
      const status = { status: error.status, headers: error.headers, code: error.code ?? null };
      return { kind: "failed", failure: failureForStatus(status, o.now()) };
    }
    return resultForThrown(error, signal);
  };

  const send = async (r: CallRequest, jsonObject: boolean): Promise<CallResult> => {
    try {
      const reply = await client.chat.completions.create(body(o, r, jsonObject), {
        signal: r.signal,
      });
      return readCompletion(reply);
    } catch (error) {
      return fail(error, r.signal);
    }
  };

  const call = async (r: CallRequest): Promise<CallResult> => {
    const memory = `${o.provider} ${o.baseUrl} ${r.model}`;
    if (o.jsonMode.has(memory)) return send(r, true);
    const first = await send(r, false);
    // DESIGN.md §10.2: a provider that rejects json_schema gets one retry with json_object
    const rejected =
      first.kind === "failed" &&
      first.failure.kind === "request_refused" &&
      (first.failure.status === 400 || first.failure.status === 422);
    if (!rejected) return first;
    const second = await send(r, true);
    if (second.kind !== "failed") o.jsonMode.add(memory);
    return second;
  };

  const listModels = async (signal?: AbortSignal): Promise<ModelsResult> => {
    const models: { id: string; name: string }[] = [];
    try {
      for await (const raw of client.models.list({ signal })) {
        const entry = modelEntry.safeParse(raw);
        const model = entry.success ? listedModel(entry.data.id, null) : null;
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
