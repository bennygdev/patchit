// Stands in for zizmor: replays a captured stdout and stderr, then exits with the given code
import { readFileSync } from "node:fs";

const [stdoutPath, stderrPath, code] = process.argv.slice(2);
process.stdout.write(readFileSync(stdoutPath));
process.stderr.write(readFileSync(stderrPath));
process.exitCode = Number(code);
