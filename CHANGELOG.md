# Changelog

## Unreleased

### Fixed

- `tool_call_index_gap` is now evaluated per choice. Indexes were pooled across choices, so a call in one choice could hide a missing index in another: a second choice starting at tool index 1 passed when a first choice supplied index 0. Reported in #1 by `BNB-LG` with a synthetic two-choice stream; the gap now reports `choice 1; missing: 0`.
- The `tool_call_index_gap` finding carries `choice` when the stream has more than one choice, and its message names the choice.

### Tests

- Added `fixtures/masked-index-gap.sse` and `fixtures/masked-index-gap-control.sse` with a unit test and a CLI exit-code test (1 vs 0). With the analyzer change reverted, the new tests fail.
- `npm test`: **32 passing tests**.

## v0.1.0 — initial release

First public release of StreamGate, an offline SSE conformance engine for OpenAI-compatible streams.

### Added

- Zero-dependency SSE parser (`parseSSE`) handling comments, multi-line `data:`, CRLF, and an unterminated final event.
- Chat Completions analyzer (`analyzeChatStream`) reconstructing streaming tool calls and reporting identity, index, argument-JSON, finish-reason, and termination findings.
- Responses API analyzer (`analyzeResponsesStream`) with `detectProtocol`, covering `response.output_item.added`, `response.function_call_arguments.delta`/`.done`, `response.output_item.done`, and terminal events. (`14163d1`)
- `--single-tool-call` mode and the `incomplete_first_call_shadows_later` / `too_many_tool_calls` invariants, with a `dynamo #16212` fixture. (`5fe13bd`)
- CLI (`streamgate`) with `--protocol auto|chat|responses`, JSON/text output, and exit codes `0` / `1` / `2`.
- Static browser playground in `docs/`, live at <https://lebyy.github.io/streamgate/>.
- TypeScript declarations, local SVG banner/flow art, seven fixtures, and a benchmark script.
- Node 22 CI workflow. (`31c33bf`)

### Fixed

- npm package `files` now includes `assets/`, so README-referenced SVGs ship in the tarball. (`78d8086`)

### Tests

- `npm test`: **27 passing tests** at release.
