import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSSE } from "../src/sse.js";
import { analyzeChatStream, formatReport } from "../src/analyzer.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "src", "cli.js");
const fixture = (name) => join(ROOT, "fixtures", name);
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
const chunk = (choices, extra = {}) => JSON.stringify({ id: "chatcmpl_t", object: "chat.completion.chunk", created: 1, model: "test-model", choices, ...extra });
const sse = (...chunks) => chunks.map((c) => `data: ${typeof c === "string" ? c : JSON.stringify(c)}\n\n`).join("");

test("parseSSE handles comments, multiline data, CRLF, and final unterminated event", () => {
  const events = parseSSE(": ping\r\nevent: message\r\ndata: a\r\ndata: b\r\n\r\ndata: last");
  assert.equal(events.length, 2);
  assert.equal(events[0].data, "a\nb");
  assert.equal(events[1].data, "last");
});

test("parseSSE rejects non-string input", () => {
  assert.throws(() => parseSSE(null), /SSE input must be a string/);
});

test("conforming fixture passes with two tool calls reconstructed", () => {
  const report = analyzeChatStream(spawnSync("cat", [fixture("conforming.sse")], { encoding: "utf8" }).stdout);
  assert.equal(report.ok, true);
  assert.equal(report.summary.model, "demo-model");
  assert.equal(report.summary.done, true);
  assert.equal(report.summary.toolCallCount, 2);
  assert.equal(report.toolCalls[0].id, "call_a");
  assert.deepEqual(report.toolCalls[0].argumentsParsed, { path: "/a" });
  assert.equal(report.toolCalls[1].id, "call_b");
  assert.deepEqual(report.findings, []);
});

test("missing tool-call id is reported", () => {
  const text = sse(
    chunk([{ index: 0, delta: { tool_calls: [{ index: 0, type: "function", function: { name: "w", arguments: "{}" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text);
  assert.equal(report.ok, false);
  assert.equal(report.findings[0].code, "missing_tool_call_id");
});

test("missing tool-call name is reported", () => {
  const text = sse(
    chunk([{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { arguments: "{}" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text);
  assert.ok(report.findings.some((f) => f.code === "missing_tool_call_name"));
});

test("missing tool-call index is reported", () => {
  const text = sse(
    chunk([{ index: 0, delta: { tool_calls: [{ id: "call_a", type: "function", function: { name: "w", arguments: "{}" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text);
  assert.ok(report.findings.some((f) => f.code === "missing_tool_call_index"));
});

test("index gaps are reported", () => {
  const report = analyzeChatStream(spawnSync("cat", [fixture("index-gap.sse")], { encoding: "utf8" }).stdout);
  assert.equal(report.ok, false);
  assert.deepEqual(report.findings.find((f) => f.code === "tool_call_index_gap").missingIndexes, [1]);
});

test("duplicate and conflicting tool-call ids are reported", () => {
  const text = sse(
    chunk([{ index: 0, delta: { tool_calls: [
      { index: 0, id: "call_same", type: "function", function: { name: "a", arguments: "{}" } },
      { index: 1, id: "call_same", type: "function", function: { name: "b", arguments: "{}" } },
    ] }, finish_reason: null }]),
    chunk([{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_changed", function: { arguments: "{}" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text);
  assert.ok(report.findings.some((f) => f.code === "duplicate_tool_call_id"));
  assert.ok(report.findings.some((f) => f.code === "conflicting_tool_call_id"));
});

test("two choices with tool calls at the same index are kept apart", () => {
  const text = sse(
    chunk([
      { index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "f", arguments: "{\"x\":1}" } }] }, finish_reason: null },
      { index: 1, delta: { tool_calls: [{ index: 0, id: "call_b", type: "function", function: { name: "g", arguments: "{\"y\":2}" } }] }, finish_reason: null },
    ]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }, { index: 1, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text);
  assert.equal(report.ok, true);
  assert.equal(report.summary.toolCallCount, 2);
  assert.deepEqual(report.toolCalls.map((c) => c.id).sort(), ["call_a", "call_b"]);
  assert.deepEqual(report.toolCalls.map((c) => c.choice).sort(), [0, 1]);
  assert.deepEqual(report.toolCalls.map((c) => c.argumentsParsed).sort((a, b) => a.x - b.x), [{ x: 1 }, { y: 2 }]);
  assert.deepEqual(report.findings, []);
});

test("llama.cpp n=2 recording keeps the two interleaved choices apart", () => {
  const report = analyzeChatStream(readFileSync(fixture("llamacpp-n2-tool-calls.sse"), "utf8"));
  assert.equal(report.ok, true);
  assert.equal(report.summary.toolCallCount, 2);
  assert.deepEqual(report.toolCalls.map((c) => c.choice), [0, 1]);
  assert.deepEqual(report.toolCalls.map((c) => c.argumentsParsed), [
    { city: "Zurich" },
    { city: "Zurich", unit: "celsius" },
  ]);
  assert.equal(report.toolCalls[0].id, "1PRWaqnYMWdKbo0vbcGOokbzCVMXF8jt");
  assert.equal(report.toolCalls[1].id, "ptSyJOOWmTIAZBHJUxJhyPhRDxQNOU1R");
  assert.deepEqual(report.findings, []);
});

test("llama.cpp n=4 recording keeps eight parallel calls across four choices apart", () => {
  const report = analyzeChatStream(readFileSync(fixture("llamacpp-n4-tool-calls.sse"), "utf8"));
  assert.equal(report.ok, true);
  assert.equal(report.summary.toolCallCount, 8);
  assert.deepEqual(report.toolCalls.map((c) => [c.choice, c.index]), [
    [0, 0], [1, 0], [2, 0], [3, 0],
    [0, 1], [1, 1], [2, 1], [3, 1],
  ]);
  assert.equal(report.toolCalls[0].argumentsParsed.city, "Zurich");
  assert.equal(report.toolCalls[4].argumentsParsed.city, "Bern");
  assert.equal(new Set(report.toolCalls.map((c) => c.id)).size, 8);
  assert.deepEqual(report.findings, []);
});

test("index gaps are per choice, so a call in another choice cannot mask a gap", () => {
  const masked = analyzeChatStream(readFileSync(fixture("masked-index-gap.sse"), "utf8"));
  assert.equal(masked.ok, false);
  const gap = masked.findings.find((f) => f.code === "tool_call_index_gap");
  assert.ok(gap, "expected tool_call_index_gap");
  assert.deepEqual(gap.missingIndexes, [0]);
  assert.equal(gap.choice, 1);
  assert.match(gap.message, /choice 1/);

  const control = analyzeChatStream(readFileSync(fixture("masked-index-gap-control.sse"), "utf8"));
  assert.equal(control.ok, true);
  assert.equal(control.summary.toolCallCount, 2);
  assert.deepEqual(control.findings, []);
});

test("CLI masked-index-gap fixture exits 1 and its control exits 0", () => {
  const masked = runCli(["--file", fixture("masked-index-gap.sse"), "--format", "text"]);
  assert.equal(masked.status, 1);
  assert.match(masked.stdout, /tool_call_index_gap/);
  assert.match(masked.stdout, /choice 1/);

  const control = runCli(["--file", fixture("masked-index-gap-control.sse"), "--format", "text"]);
  assert.equal(control.status, 0);
  assert.match(control.stdout, /^PASS —/);
});

test("invalid tool arguments JSON is reported", () => {
  const text = sse(
    chunk([{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "w", arguments: "{bad" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text);
  assert.ok(report.findings.some((f) => f.code === "invalid_tool_arguments"));
});

test("finish reason and [DONE] invariants are reported", () => {
  const noDone = analyzeChatStream(spawnSync("cat", [fixture("no-done.sse")], { encoding: "utf8" }).stdout);
  assert.equal(noDone.findings[0].code, "missing_done");

  const mismatch = analyzeChatStream(sse(
    chunk([{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "w", arguments: "{}" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "stop" }]),
    "[DONE]",
  ));
  assert.ok(mismatch.findings.some((f) => f.code === "finish_reason_missing_for_tool_calls"));

  const falsePositive = analyzeChatStream(sse(
    chunk([{ index: 0, delta: { content: "hi" }, finish_reason: "tool_calls" }]),
    "[DONE]",
  ));
  assert.ok(falsePositive.findings.some((f) => f.code === "finish_reason_tool_calls_without_calls"));
});

test("event after [DONE] and duplicate [DONE] are reported", () => {
  const report = analyzeChatStream(sse("[DONE]", chunk([{ index: 0, delta: { content: "late" }, finish_reason: "stop" }]), "[DONE]"));
  assert.ok(report.findings.some((f) => f.code === "event_after_done"));
  assert.ok(report.findings.some((f) => f.code === "duplicate_done"));
});

test("invalid JSON and malformed chunk shapes are reported", () => {
  const report = analyzeChatStream(sse("not json", { id: "x" }));
  assert.ok(report.findings.some((f) => f.code === "invalid_json"));
  assert.ok(report.findings.some((f) => f.code === "invalid_chunk_shape"));
});

test("formatReport is human-readable", () => {
  const report = analyzeChatStream(sse("[DONE]"));
  assert.match(formatReport(report), /^PASS — 0 chunk\(s\)/);
});

test("CLI conforming fixture exits 0", () => {
  const result = runCli(["--file", fixture("conforming.sse")]);
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.toolCalls.length, 2);
});

test("CLI bad fixture exits 1 and text format is readable", () => {
  const result = runCli(["--file", fixture("missing-id.sse"), "--format", "text"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^FAIL —/);
  assert.match(result.stdout, /missing_tool_call_id/);
});

test("CLI missing file exits 2", () => {
  const result = runCli(["--file", join(ROOT, "fixtures", "nope.sse")]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Could not read stream file/);
});

test("CLI help exits 0", () => {
  const result = runCli(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage: streamgate/);
});

test("dynamo #16212 fixture flags the incomplete first call and single-call mode", () => {
  const text = spawnSync("cat", [fixture("dynamo-16212.sse")], { encoding: "utf8" }).stdout;
  const report = analyzeChatStream(text);
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((f) => f.code === "missing_tool_call_id"));
  assert.ok(report.findings.some((f) => f.code === "incomplete_first_call_shadows_later"));
  assert.equal(report.toolCalls.length, 2);

  const single = analyzeChatStream(text, { parallelToolCalls: false });
  assert.ok(single.findings.some((f) => f.code === "too_many_tool_calls"));
});

test("single-tool-call mode passes one complete call", () => {
  const text = sse(
    chunk([{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "w", arguments: "{}" } }] }, finish_reason: null }]),
    chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]),
    "[DONE]",
  );
  const report = analyzeChatStream(text, { parallelToolCalls: false });
  assert.equal(report.ok, true);
  assert.equal(report.findings.length, 0);
});

test("CLI --single-tool-call flags two calls", () => {
  const result = runCli(["--file", fixture("conforming.sse"), "--single-tool-call"]);
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.ok(report.findings.some((f) => f.code === "too_many_tool_calls"));
});

import { analyzeResponsesStream, detectProtocol } from "../src/responses.js";

test("detectProtocol distinguishes chat and Responses streams", () => {
  const chat = spawnSync("cat", [fixture("conforming.sse")], { encoding: "utf8" }).stdout;
  const responses = spawnSync("cat", [fixture("responses-conforming.sse")], { encoding: "utf8" }).stdout;
  assert.equal(detectProtocol(chat), "chat");
  assert.equal(detectProtocol(responses), "responses");
});

test("Responses conforming fixture reconstructs the function call", () => {
  const text = spawnSync("cat", [fixture("responses-conforming.sse")], { encoding: "utf8" }).stdout;
  const report = analyzeResponsesStream(text);
  assert.equal(report.protocol, "responses");
  assert.equal(report.ok, true);
  assert.equal(report.summary.done, true);
  assert.equal(report.summary.toolCallCount, 1);
  assert.equal(report.toolCalls[0].id, "call_demo_1");
  assert.equal(report.toolCalls[0].itemId, "fc_demo_1");
  assert.equal(report.toolCalls[0].name, "get_weather");
  assert.deepEqual(report.toolCalls[0].argumentsParsed, { location: "Paris" });
});

test("Responses fixture reports missing call_id and invalid arguments", () => {
  const text = spawnSync("cat", [fixture("responses-bad.sse")], { encoding: "utf8" }).stdout;
  const report = analyzeResponsesStream(text);
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((f) => f.code === "missing_tool_call_id"));
  assert.ok(report.findings.some((f) => f.code === "invalid_tool_arguments"));
});

test("Responses ordering and terminal invariants are reported", () => {
  const event = (type, extra = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`;
  const text = [
    event("response.output_item.added", { output_index: 0, item: { id: "fc_1", type: "function_call", call_id: "call_1", name: "w", arguments: "{}" } }),
    event("response.output_item.added", { output_index: 0, item: { id: "fc_2", type: "function_call", call_id: "call_1", name: "w", arguments: "{}" } }),
    event("response.function_call_arguments.delta", { item_id: "fc_9", output_index: 2, delta: "{}" }),
    event("response.output_item.done", { output_index: 3, item: { id: "fc_3", type: "function_call", call_id: "call_3", name: "w", arguments: "{}" } }),
    event("response.completed", { response: { id: "resp_1", status: "completed" } }),
    event("response.output_item.added", { output_index: 4, item: { id: "fc_4", type: "function_call", call_id: "call_4", name: "w", arguments: "{}" } }),
  ].join("");
  const report = analyzeResponsesStream(text);
  const codes = report.findings.map((f) => f.code);
  assert.ok(codes.includes("duplicate_tool_call_id"));
  assert.ok(codes.includes("unknown_output_item"));
  assert.ok(codes.includes("output_item_done_without_added"));
  assert.ok(codes.includes("event_after_terminal"));
  assert.ok(codes.includes("missing_output_item_done"));
});

test("Responses terminal and argument-done invariants", () => {
  const event = (type, extra = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...extra })}\n\n`;
  const noTerminal = event("response.output_item.added", { output_index: 0, item: { id: "fc_1", type: "function_call", call_id: "call_1", name: "w", arguments: "{}" } });
  assert.ok(analyzeResponsesStream(noTerminal).findings.some((f) => f.code === "missing_terminal_event"));

  const mismatch = [
    event("response.output_item.added", { output_index: 0, item: { id: "fc_1", type: "function_call", call_id: "call_1", name: "w", arguments: "" } }),
    event("response.function_call_arguments.delta", { item_id: "fc_1", output_index: 0, delta: "{\"a\":1}" }),
    event("response.function_call_arguments.done", { item_id: "fc_1", output_index: 0, arguments: "{\"a\":2}" }),
    event("response.output_item.done", { output_index: 0, item: { id: "fc_1", type: "function_call", call_id: "call_1", name: "w", arguments: "{\"a\":2}" } }),
    event("response.completed", { response: { id: "resp_1", status: "completed" } }),
  ].join("");
  assert.ok(analyzeResponsesStream(mismatch).findings.some((f) => f.code === "arguments_done_mismatch"));
});

test("CLI auto-detects the Responses fixture", () => {
  const result = runCli(["--file", fixture("responses-conforming.sse")]);
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.protocol, "responses");
  assert.equal(report.ok, true);
});

test("CLI reports the bad Responses fixture with exit 1", () => {
  const result = runCli(["--file", fixture("responses-bad.sse"), "--format", "text"]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^FAIL —/);
  assert.match(result.stdout, /missing_tool_call_id/);
});
