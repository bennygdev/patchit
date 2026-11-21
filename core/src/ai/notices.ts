import type { ProviderId } from "../api/common.ts";
import type { AiSettings } from "./providers.ts";

// DESIGN.md §10.5: the note every training-tier payload carries
export const TRAINING_NOTE =
  "Only package and advisory data was sent, because this provider may train on it. A paid key or a local model gives a fuller explanation.";

// DESIGN.md §10.1: Gemini's free-tier notice, in plain words
export const GEMINI_FREE_NOTICE = [
  "Gemini's free tier: Google may use what patchit sends to improve its products, and people may read it, so don't send confidential code.",
  "On this tier patchit sends only package names, versions and advisory text, never your files or their paths.",
  "You must be 18 or older to use it.",
  "Google's terms allow only paid services for apps made available in the EEA, Switzerland or the UK. Whether a bring-your-own-key tool like patchit counts is unclear, so the choice is yours.",
].join(" ");

const GEMINI_PAID_NOTICE =
  "With a paid Gemini key, Google doesn't use what patchit sends to improve its products. Pick the paid tier only if your key is on a paid plan.";

const ANTHROPIC_NOTICE =
  "Anthropic doesn't train on API data. It deletes API inputs and outputs within 30 days, with exceptions such as policy enforcement.";

const OPENAI_NOTICE =
  "OpenAI doesn't train on API data unless your organisation opted in. It keeps abuse-monitoring logs for up to 30 days.";

const OLLAMA_NOTICE =
  "Ollama runs on this computer, so the redacted payload goes to the Ollama server at the address shown and no further.";

const COMPATIBLE_TRAINS_NOTICE =
  "patchit can't tell what this endpoint does with what it's sent, so it treats it as one that may train on it: only package names, versions and advisory text are sent. Change this in Settings if you know it doesn't.";

const COMPATIBLE_PRIVATE_NOTICE =
  "You said this endpoint doesn't train on what it's sent, so patchit sends the redacted payload, file excerpts included, to the address shown. Whoever runs it receives it.";

type NoticeSettings = Pick<AiSettings, "geminiTier" | "customTrainsOnInput">;

// The data-terms notice shown at set-up and in every preview (DESIGN.md §10.1, §10.6)
export function noticeFor(id: ProviderId, ai: NoticeSettings): string {
  switch (id) {
    case "anthropic":
      return ANTHROPIC_NOTICE;
    case "openai":
      return OPENAI_NOTICE;
    case "gemini":
      return ai.geminiTier === "free" ? GEMINI_FREE_NOTICE : GEMINI_PAID_NOTICE;
    case "ollama":
      return OLLAMA_NOTICE;
    case "openai-compatible":
      return ai.customTrainsOnInput ? COMPATIBLE_TRAINS_NOTICE : COMPATIBLE_PRIVATE_NOTICE;
  }
}
