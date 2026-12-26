# Fixtures

- `conforming.sse` — two parallel tool calls, complete identities, contiguous indexes, finish reason, usage chunk, `[DONE]`.
- `missing-id.sse` — a tool call with a name and arguments but no `id`.
- `index-gap.sse` — tool-call indexes 0 and 2, missing 1.
- `no-done.sse` — a complete text stream without `[DONE]`.
