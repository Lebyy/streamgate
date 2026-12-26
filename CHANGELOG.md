# Changelog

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
