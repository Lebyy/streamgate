import { analyzeChatStream } from "../src/analyzer.js";

function makeStream(chunks) {
  const parts = [];
  for (let i = 0; i < chunks; i += 1) {
    const delta = i === 0
      ? { role: "assistant", content: "x".repeat(48) }
      : { content: "x".repeat(48) };
    parts.push(`data: ${JSON.stringify({ id: "bench", object: "chat.completion.chunk", created: 1, model: "bench", choices: [{ index: 0, delta, finish_reason: i === chunks - 1 ? "stop" : null }] })}\n\n`);
  }
  parts.push("data: [DONE]\n\n");
  return parts.join("");
}

for (const chunks of [100, 1000, 10000]) {
  const text = makeStream(chunks);
  const runs = chunks === 10000 ? 5 : 20;
  const start = performance.now();
  let report;
  for (let i = 0; i < runs; i += 1) report = analyzeChatStream(text);
  const ms = (performance.now() - start) / runs;
  const bytes = Buffer.byteLength(text);
  console.log(JSON.stringify({ chunks, bytes, runs, meanMs: Number(ms.toFixed(3)), mbPerSec: Number((bytes / 1024 / 1024 / (ms / 1000)).toFixed(2)), ok: report.ok }));
}
