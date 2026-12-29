# Fixtures

- `conforming.sse` — two parallel tool calls, complete identities, contiguous indexes, finish reason, usage chunk, `[DONE]`.
- `missing-id.sse` — a tool call with a name and arguments but no `id`.
- `index-gap.sse` — tool-call indexes 0 and 2, missing 1.
- `no-done.sse` — a complete text stream without `[DONE]`.
- `llamacpp-n2-tool-calls.sse` — real recording from `ghcr.io/ggml-org/llama.cpp:server` build `b13741-96585a55b` (`--jinja -np 4`, `n: 2`): two choices interleaved in separate events, each with a tool call at index 0. Shared in issue #1.
- `llamacpp-n4-tool-calls.sse` — real recording from the same llama.cpp build with `n: 4`, `parallel_tool_calls: true`, two calls per choice (Zurich and Bern), 118 events. Shared in issue #1.
- `masked-index-gap.sse` — two choices in one chunk; choice 1's only tool call is at index 1, which is a gap within choice 1. Reported from issue #1 by `BNB-LG` (2026-12-29): before the per-choice gap check, choice 0's index 0 masked the gap and the stream passed.
- `masked-index-gap-control.sse` — the same stream with choice 1's tool call moved to index 0; both calls survive and it passes. Pairs with `masked-index-gap.sse` as a CI exit-code check (1 vs 0).
- `dynamo-16212.sse` — tool call index 0 is identity-incomplete while call index 1 is complete; reproduces the `dynamo #16212` selection hazard.

## Responses API fixtures

These follow the documented OpenAI Responses API streaming event family (synthetic, not captured vendor output):

- `responses-conforming.sse` — `response.created`, one function call with `call_id`/`name`, argument deltas, arguments.done, output_item.done, and `response.completed`.
- `responses-bad.sse` — the same shape with no `call_id` and arguments that are not valid JSON.
