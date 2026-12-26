#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { analyzeChatStream, formatReport } from "./analyzer.js";
import { analyzeResponsesStream, detectProtocol } from "./responses.js";

const USAGE = `Usage: streamgate --file <stream.sse> [--protocol auto|chat|responses] [--format json|text] [--allow-missing-done] [--single-tool-call] [--allow-missing-terminal]

Validate an OpenAI-compatible chat-completion or Responses API SSE stream.
Protocol defaults to auto-detect.
Exit 0: conforming. Exit 1: findings. Exit 2: invalid input/usage.`;

class InputError extends Error {}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        file: { type: "string" },
        protocol: { type: "string", default: "auto" },
        format: { type: "string", default: "json" },
        "allow-missing-done": { type: "boolean", default: false },
        "allow-missing-terminal": { type: "boolean", default: false },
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
  if (!["auto", "chat", "responses"].includes(values.protocol)) throw new InputError("--protocol must be auto, chat, or responses.");

  let text;
  try {
    text = await readFile(values.file, "utf8");
  } catch {
    throw new InputError(`Could not read stream file: ${values.file}`);
  }

  const protocol = values.protocol === "auto" ? detectProtocol(text) : values.protocol;
  const report = protocol === "responses"
    ? analyzeResponsesStream(text, { requireTerminal: !values["allow-missing-terminal"] })
    : analyzeChatStream(text, { requireDone: !values["allow-missing-done"], parallelToolCalls: !values["single-tool-call"] });

  process.stdout.write(values.format === "text" ? `${formatReport(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`${JSON.stringify({ error: error.message })}\n`);
  process.exitCode = 2;
}
