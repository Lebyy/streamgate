# Fixtures

- `conforming.sse` — two parallel tool calls, complete identities, contiguous indexes, finish reason, usage chunk, `[DONE]`.
- `missing-id.sse` — a tool call with a name and arguments but no `id`.
- `index-gap.sse` — tool-call indexes 0 and 2, missing 1.
- `no-done.sse` — a complete text stream without `[DONE]`.
- `dynamo-16212.sse` — tool call index 0 is identity-incomplete while call index 1 is complete; reproduces the `dynamo #16212` selection hazard.
