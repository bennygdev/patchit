import type { Settings } from "@patchit/core/api/settings";
import { useId } from "react";
import { Choice } from "@/components/choice";
import { Toggle } from "@/components/toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SettingsSave } from "@/screens/settings/logic";
import { SavedNote, useSaved } from "@/screens/settings/saved";

// DESIGN.md §10.1, §10.5: Gemini's tier, the Ollama and compatible URLs, and training on input
export function AiEndpoint({ ai, patch }: { ai: Settings["ai"]; patch: SettingsSave }) {
  const id = useId();
  const { saved, flash } = useSaved();
  const compatible = ai.provider === "openai-compatible";
  return (
    <>
      {ai.provider === "gemini" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-tier`}>Your Gemini key's tier</Label>
          <Choice
            id={`${id}-tier`}
            label="Gemini tier"
            value={ai.geminiTier}
            options={[
              { value: "free", label: "Free tier: Google may train on what's sent" },
              { value: "paid", label: "Paid tier: no training" },
            ]}
            onChange={(geminiTier) => patch({ ai: { geminiTier } })}
          />
          <p className="text-xs text-muted-foreground">
            patchit can't tell from the key, so it assumes free. Changing it asks you again before
            the next send.
          </p>
        </div>
      )}

      {(ai.provider === "ollama" || compatible) && (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const value = new FormData(e.currentTarget).get("baseUrl");
            if (typeof value === "string" && value.trim()) {
              patch({ ai: { baseUrl: value.trim() } }, flash);
            }
          }}
        >
          <Label htmlFor={`${id}-url`}>{compatible ? "Endpoint URL" : "Ollama's address"}</Label>
          <div className="flex items-center gap-2">
            <Input
              key={ai.baseUrl ?? ""}
              id={`${id}-url`}
              name="baseUrl"
              defaultValue={ai.baseUrl ?? ""}
              placeholder={compatible ? "https://…/v1" : undefined}
              className="font-mono"
              spellCheck={false}
              autoComplete="off"
            />
            <Button type="submit" variant="outline">
              Save
            </Button>
            <SavedNote saved={saved} />
          </div>
          <p className="text-xs text-muted-foreground">
            {compatible
              ? "https://, or http:// to this computer. The key is tied to this URL: change the URL and you'll be asked for the key again."
              : "Only the port can change (or the host, to host.docker.internal, in Docker). A model on another machine is an OpenAI-compatible endpoint."}
          </p>
        </form>
      )}

      {compatible && (
        <div className="flex items-start justify-between gap-3">
          <div>
            <Label htmlFor={`${id}-trains`}>This endpoint may train on what's sent</Label>
            <p className="text-xs text-muted-foreground">
              On until you know it doesn't. Turning it off asks you again before the next send.
            </p>
          </div>
          <Toggle
            id={`${id}-trains`}
            checked={ai.customTrainsOnInput}
            onCheckedChange={(customTrainsOnInput) => patch({ ai: { customTrainsOnInput } })}
          />
        </div>
      )}
    </>
  );
}
