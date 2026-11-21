import type { Settings, SettingsPatch } from "@patchit/core/api/settings";
import { useId } from "react";
import { useModels } from "@/api/queries";
import { Choice } from "@/components/choice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MODEL_MAX, modelOrNull } from "@/screens/settings/logic";

type Patch = (body: SettingsPatch) => void;

function TextModel({
  id,
  label,
  value,
  placeholder,
  onSave,
}: {
  id: string;
  label: string;
  value: string | null;
  placeholder: string;
  onSave: (model: string | null) => void;
}) {
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const text = new FormData(e.currentTarget).get("model");
        if (typeof text === "string") onSave(modelOrNull(text));
      }}
    >
      <Input
        key={value ?? ""}
        id={id}
        name="model"
        aria-label={label}
        defaultValue={value ?? ""}
        maxLength={MODEL_MAX}
        placeholder={placeholder}
        className="font-mono"
        spellCheck={false}
        autoComplete="off"
      />
      <Button type="submit" variant="outline">
        Save
      </Button>
    </form>
  );
}

// DESIGN.md §10.11: the provider's own list, or any model typed in; nothing is suggested unasked
export function ModelFields({ ai, patch }: { ai: Settings["ai"]; patch: Patch }) {
  const id = useId();
  const models = useModels(ai.provider);
  const list = models.data?.models ?? [];
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={list.length > 0 ? `${id}-model` : `${id}-typed`}>Model</Label>
        {list.length > 0 && (
          <Choice
            id={`${id}-model`}
            label="Model"
            value={ai.model}
            placeholder="Choose a model"
            options={list.map((m) => ({ value: m.id, label: m.name }))}
            onChange={(model) => patch({ ai: { model } })}
          />
        )}
        {models.isPending && <p className="text-xs text-muted-foreground">Loading models…</p>}
        {models.error && (
          <p className="text-xs text-muted-foreground">
            The model list isn't available: {models.error.failure.error.message}
          </p>
        )}
        <TextModel
          id={`${id}-typed`}
          label="Model ID"
          value={ai.model}
          placeholder="Or type a model ID"
          onSave={(model) => patch({ ai: { model } })}
        />
      </div>

      {ai.provider === "anthropic" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-fallback`}>Fallback model</Label>
          <TextModel
            id={`${id}-fallback`}
            label="Fallback model"
            value={ai.fallbackModel}
            placeholder="None"
            onSave={(fallbackModel) => patch({ ai: { fallbackModel } })}
          />
          <p className="text-xs text-muted-foreground">
            If the model declines, patchit asks this one once. Leave it empty for none.
          </p>
        </div>
      )}
    </>
  );
}
