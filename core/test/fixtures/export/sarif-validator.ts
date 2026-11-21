import { readFileSync } from "node:fs";
import ajvDraft04 from "ajv-draft-04";
import ajvFormats from "ajv-formats";

// Draft-04: zod's converter reads uri-reference as a full URL and refuses valid relative paths
const SCHEMA_PATH = new URL("./sarif-schema-2.1.0.json", import.meta.url);

export type SchemaCheck = { valid: boolean; errors: string[] };

export function sarifValidator(): (value: unknown) => SchemaCheck {
  const ajv = new ajvDraft04.default({ allErrors: true });
  ajvFormats.default(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(SCHEMA_PATH, "utf8")));
  return (value) => {
    const valid = validate(value);
    const errors = (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? ""}`);
    return { valid: valid === true, errors };
  };
}
