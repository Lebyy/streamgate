<div align="center">

<img src="assets/banner.svg" alt="StreamGate: OpenAI SSE chunks pass through a conformance gate into a structured report" width="100%" />

### 🚪 Offline conformance for OpenAI-compatible streams

Paste a captured SSE response and get a deterministic report on **tool-call identity, indexes, arguments, finish reasons, and termination** — for both Chat Completions and Responses API event streams. Browser, CLI, or library. No model calls, no network, no runtime dependencies.

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-4F8CFF?style=for-the-badge)](#-scope-and-limits)
[![Tests](https://img.shields.io/badge/tests-32_passing-2DE2BD?style=for-the-badge&logo=githubactions&logoColor=white)](test/streamgate.test.js)
[![License](https://img.shields.io/badge/license-MIT-22C55E?style=for-the-badge)](LICENSE)
[![Status](https://img.shields.io/badge/status-MVP-FFC857?style=for-the-badge)](#-scope-and-limits)

[**Playground**](https://lebyy.github.io/streamgate/) · [**Run the CLI**](#-run-it) · [**Validation issue**](https://github.com/Lebyy/streamgate/issues/1) · [**Found a bug?**](https://github.com/Lebyy/streamgate/issues)

</div>

---

## ✨ Why this exists

OpenAI-compatible servers and gateways all emit the same shape — SSE `data:` chunks with `choices[].delta.tool_calls[]` — but small divergences break clients:

- [rkllama #453](https://github.com/Ftelf/rkllama/issues/453) (2026-12-25): a tool call has only a name and arguments; "Ollama also sends an `id` and the `index` of the call. A client that needs them, for example to put `tool_call_id` into the tool result, has to invent them."
- [dynamo #16212](https://github.com/ai-dynamo/dynamo/issues/16212) (2026-10-12): with `parallel_tool_calls: false`, streaming "can forward identity-incomplete call 0 deltas" and exclude a complete later call. The `fixtures/dynamo-16212.sse` fixture and `--single-tool-call` mode reproduce this shape.

This MVP takes the smallest independently useful slice: **an offline parser + analyzers over a captured stream**, covering two protocol surfaces:

| Protocol | Event shape | Analyzer |
|---|---|---|
| Chat Completions | `choices[].delta.tool_calls[]` + `[DONE]` | `analyzeChatStream` |
| Responses API | `response.*` events (`output_item.added`, `function_call_arguments.*`, `output_item.done`, `completed`) | `analyzeResponsesStream` |

> Boundary conformance only.
> Valid JSON does not prove the model's tool arguments are semantically correct.

## 🚀 Run it

Requires **Node.js 20+**. No install step for the repo itself.

### Install as a package

```sh
npm install @lebyy/streamgate
npx streamgate --file stream.sse
```

> Not yet published to npm. The tarball is publish-ready; install from a local `npm pack` tarball until the first release is published.

```sh
npm test
npm run demo
npm run demo:bad
npm run bench
```

`npm run demo` validates `fixtures/conforming.sse` and exits `0`:

```json
{
  "ok": true,
  "summary": {
    "chunks": 6,
    "done": true,
    "toolCallCount": 2
  },
  "findings": []
}
```

`npm run demo:bad` exits `1` and reports `missing_tool_call_id`.

### CLI

```sh
node src/cli.js --file fixtures/missing-id.sse --format text
node src/cli.js --file fixtures/dynamo-16212.sse --single-tool-call
node src/cli.js --file fixtures/responses-conforming.sse --format text
```

`--protocol auto|chat|responses` defaults to `auto`; Responses captures are detected by `response.*` event types.

Exit codes: `0` conforming · `1` findings · `2` invalid input/usage.

### Playground

```sh
npm run playground
# http://localhost:4173/docs/
```

Open the page, paste a stream, or load one of the six sample fixtures. Everything runs in the browser — nothing is uploaded.

## 🧭 What it checks

| Invariant | Finding code |
|---|---|
| Tool call has an `id` | `missing_tool_call_id` |
| Index 0 is identity-complete when a later call is complete | `incomplete_first_call_shadows_later` |
| One tool call when `parallel_tool_calls` is false | `too_many_tool_calls` |
| Tool call has a function `name` | `missing_tool_call_name` |
| Tool-call deltas have a non-negative `index` | `missing_tool_call_index` |
| Indexes are contiguous from `0`, per choice | `tool_call_index_gap` |
| One call cannot reuse or change an `id` | `duplicate_tool_call_id`, `conflicting_tool_call_id` |
| One call cannot change its `name` | `conflicting_tool_call_name` |
| Accumulated arguments are valid JSON | `invalid_tool_arguments` |
| Tool calls and `finish_reason` agree | `finish_reason_missing_for_tool_calls`, `finish_reason_tool_calls_without_calls` |
| Stream ends with exactly one `[DONE]` | `missing_done`, `duplicate_done` |
| Nothing arrives after `[DONE]` | `event_after_done` |
| Chunks are JSON objects with `choices` | `invalid_json`, `invalid_chunk_shape` |

### Responses API invariants

| Invariant | Finding code |
|---|---|
| Function call has `call_id` | `missing_tool_call_id` |
| Function call has a `name` | `missing_tool_call_name` |
| Function call has an output item `id` | `missing_output_item_id` |
| Function call has `output_index` | `missing_tool_call_index` |
| Output indexes are unique | `duplicate_output_index` |
| `output_item.done` follows `output_item.added` | `output_item_done_without_added` |
| Added items are finished | `missing_output_item_done` |
| Argument deltas belong to an added function call | `unknown_output_item`, `unexpected_arguments_delta` |
| `arguments.done` matches concatenated deltas | `arguments_done_mismatch` |
| Arguments are valid JSON | `invalid_tool_arguments` |
| Terminal event is present and unique | `missing_terminal_event`, `duplicate_terminal_event` |
| Nothing follows the terminal event | `event_after_terminal` |
| `response.failed` is surfaced | `response_failed` |

## 🏗️ How it works

<div align="center">
<img src="assets/flow.svg" alt="Architecture: captured SSE enters parseSSE, then analyzeChatStream, producing a JSON report, CLI exit code, and browser playground" width="100%" />
</div>

`parseSSE()` turns raw text into events. `analyzeChatStream()` walks chunks, accumulates tool calls, and emits a `StreamReport` with `summary`, `toolCalls`, and `findings`. The CLI, browser playground, and npm entry point all import the same `src/analyzer.js`.

### Library

```js
import { analyzeChatStream } from "@lebyy/streamgate";

const report = analyzeChatStream(sseText);
console.log(report.ok, report.findings);
```

TypeScript declarations are included at `types/index.d.ts`.

### Benchmark

`npm run bench` analyzes generated streams of 100 / 1,000 / 10,000 chunks and prints mean latency and throughput. It measures this parser on this machine only — no provider or model timing claim.

## 🧪 Tests

`npm test` runs the Node.js test runner across the parser, both analyzers, the CLI, and all eleven fixtures. Current suite: **32 passing tests**.

## 🔍 Scope and limits

- ✅ OpenAI-compatible chat-completion SSE chunks
- ✅ Responses API `response.*` streaming event family
- ✅ comments, multi-line `data:`, CRLF, unterminated final event
- ✅ tool-call reconstruction, parallel calls, index and identity checks
- ✅ multiple choices: tool calls are tracked per choice, so choices using the same tool-call index stay separate, whether they arrive in one chunk or interleaved across events
  - ✅ index gaps are checked per choice, so a call in one choice cannot mask a missing index in another
- ✅ CLI, browser playground, TypeScript declarations
- ✅ `--single-tool-call` mode for `parallel_tool_calls: false` captures
- ❌ no live endpoint probing, proxy, or network
- ❌ no semantic argument validation, tool execution, or model calls
- ❌ no Anthropic events, live endpoints, or provider-specific extensions yet

Passing fixtures only prove those fixtures conform.

## 📣 Validation

- [Open validation issue #1](https://github.com/Lebyy/streamgate/issues/1)
- No adoption, stars, benchmark, or production-impact claims yet.
- Have a malformed stream? Share a **sanitized synthetic fixture** — no secrets, tokens, or private data.

## 📄 License

MIT © Lebyy
