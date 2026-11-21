import { scrub } from "@patchit/core/github/scrub";
import { stripControl } from "@patchit/core/scanners/run/output";

export type Log = {
  request(method: string, path: string, status: number, ms: number): void;
  error(where: string, error: unknown): void;
  note(text: string): void;
};

const MAX_FRAMES = 6;

// DESIGN.md §13.9: control characters go before secrets are matched, part by part, so neither
// an escape nor a split secret slips through
export function createLog(write: (line: string) => void, secrets: () => readonly string[]): Log {
  const clean = (text: string): string => scrub(stripControl(text), secrets());
  return {
    request(method, path, status, ms) {
      write(`${clean(method)} ${clean(path)} ${status} ${Math.round(ms)}ms`);
    },
    error(where, error) {
      const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      write(`error: ${clean(where)}: ${clean(text)}`);
      const stack = error instanceof Error ? (error.stack ?? "") : "";
      const frames = stack.split("\n").filter((line) => line.trimStart().startsWith("at "));
      for (const frame of frames.slice(0, MAX_FRAMES)) write(`  ${clean(frame.trim())}`);
    },
    note(text) {
      write(clean(text));
    },
  };
}
