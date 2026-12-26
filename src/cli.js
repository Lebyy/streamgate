#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { analyzeChatStream, formatReport } from "./analyzer.js";

const USAGE = `Usage: streamgate --file <stream.sse> [--format json|text] [--allow-missing-done] [--single-tool-call]

Validate an OpenAI-compatible chat-completion SSE stream.
Exit 0: conforming. Exit 1: findings. Exit 2: invalid input/usage.`;

class InputError extends Error {}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        file: { type: "string" },
        format: { type: "string", default: "json" },
        "allow-missing-done": { type: "boolean", default: false },
        "single-tool-call": { type: "boolean", default: false },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
    }));
  } catch (error) {
    throw new InputError(error.message);
  }
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (!values.file) throw new InputError("Missing required --file.");
  if (!["json", "text"].includes(values.format)) throw new InputError("--format must be json or text.");

  let text;
  try {
    text = await readFile(values.file, "utf8");
  } catch {
    throw new InputError(`Could not read stream file: ${values.file}`);
  }

  const report = analyzeChatStream(text, { requireDone: !values["allow-missing-done"], parallelToolCalls: !values["single-tool-call"] });
  process.stdout.write(values.format === "text" ? `${formatReport(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`${JSON.stringify({ error: error.message })}\n`);
  process.exitCode = 2;
}
