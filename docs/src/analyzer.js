import { parseSSE } from "./sse.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function finding(code, message, extra = {}) {
  return { code, severity: "error", message, ...extra };
}

/**
 * Analyze an OpenAI-compatible chat completion SSE stream.
 * Deterministic: no network, no model, no provider calls.
 * @param {string} sseText
 * @param {{requireDone?: boolean, parallelToolCalls?: boolean}} [options]
 */
export function analyzeChatStream(sseText, options = {}) {
  const requireDone = options.requireDone !== false;
  const parallelToolCalls = options.parallelToolCalls !== false;
  const events = parseSSE(sseText);
  const findings = [];
  const toolCalls = new Map();
  const usedIds = new Map();
  const finishReasons = [];
  const texts = [];
  let doneCount = 0;
  let doneSeen = false;
  let chunks = 0;
  let model = null;
  let streamId = null;
  let created = null;

  for (const event of events) {
    if (doneSeen) {
      findings.push(finding("event_after_done", `Event ${event.index} arrived after [DONE].`, { eventIndex: event.index, line: event.line }));
    }
    if (event.data === "[DONE]") {
      doneCount += 1;
      if (doneCount > 1) {
        findings.push(finding("duplicate_done", "[DONE] appeared more than once.", { eventIndex: event.index, line: event.line }));
      }
      doneSeen = true;
      continue;
    }
    let chunk;
    try {
      chunk = JSON.parse(event.data);
    } catch {
      findings.push(finding("invalid_json", `Event ${event.index} is not valid JSON.`, { eventIndex: event.index, line: event.line }));
      continue;
    }
    if (!isObject(chunk)) {
      findings.push(finding("invalid_chunk_shape", `Event ${event.index} is not a JSON object.`, { eventIndex: event.index }));
      continue;
    }
    chunks += 1;
    if (typeof chunk.model === "string" && model === null) model = chunk.model;
    if (typeof chunk.id === "string" && streamId === null) streamId = chunk.id;
    if (Number.isInteger(chunk.created) && created === null) created = chunk.created;

    if (!Array.isArray(chunk.choices)) {
      findings.push(finding("invalid_chunk_shape", `Event ${event.index} has no choices array.`, { eventIndex: event.index }));
      continue;
    }

    for (const [choicePosition, choice] of chunk.choices.entries()) {
      if (!isObject(choice)) continue;
      const choiceIndex = Number.isInteger(choice.index) ? choice.index : choicePosition;
      const delta = isObject(choice.delta) ? choice.delta : {};
      if (typeof delta.content === "string") texts.push(delta.content);
      if (typeof choice.finish_reason === "string" && choice.finish_reason !== null) {
        finishReasons.push(choice.finish_reason);
      }
      if (!Array.isArray(delta.tool_calls)) continue;

      delta.tool_calls.forEach((tc, arrayIndex) => {
        if (!isObject(tc)) {
          findings.push(finding("invalid_tool_call_delta", `Event ${event.index} has a non-object tool call delta.`, { eventIndex: event.index, arrayIndex }));
          return;
        }
        const hasIndex = Number.isInteger(tc.index) && tc.index >= 0;
        if (!hasIndex) {
          findings.push(finding("missing_tool_call_index", `Event ${event.index} tool call delta has no non-negative integer index.`, { eventIndex: event.index, arrayIndex }));
        }
        const key = hasIndex ? `c:${choiceIndex}:i:${tc.index}` : `c:${choiceIndex}:a:${event.index}:${arrayIndex}`;
        if (!toolCalls.has(key)) {
          toolCalls.set(key, { index: hasIndex ? tc.index : null, choice: choiceIndex, id: null, name: null, arguments: "", firstEvent: event.index, events: 0 });
        }
        const call = toolCalls.get(key);
        call.events += 1;

        if (typeof tc.id === "string" && tc.id.length > 0) {
          if (call.id === null) {
            call.id = tc.id;
            if (usedIds.has(tc.id) && usedIds.get(tc.id) !== key) {
              findings.push(finding("duplicate_tool_call_id", `Tool call id "${tc.id}" is used by more than one call.`, { eventIndex: event.index, toolCallId: tc.id }));
            } else {
              usedIds.set(tc.id, key);
            }
          } else if (call.id !== tc.id) {
            findings.push(finding("conflicting_tool_call_id", `Tool call ${hasIndex ? tc.index : "?"} changed id from "${call.id}" to "${tc.id}".`, { eventIndex: event.index, toolCallIndex: call.index }));
          }
        }

        const fn = isObject(tc.function) ? tc.function : null;
        if (fn && typeof fn.name === "string" && fn.name.length > 0) {
          if (call.name === null) call.name = fn.name;
          else if (call.name !== fn.name) {
            findings.push(finding("conflicting_tool_call_name", `Tool call ${hasIndex ? tc.index : "?"} changed name from "${call.name}" to "${fn.name}".`, { eventIndex: event.index, toolCallIndex: call.index }));
          }
        }
        if (fn && typeof fn.arguments === "string") call.arguments += fn.arguments;
      });
    }
  }

  const calls = [...toolCalls.values()].sort((a, b) => {
    if (a.index === null && b.index === null) return 0;
    if (a.index === null) return 1;
    if (b.index === null) return -1;
    if (a.index !== b.index) return a.index - b.index;
    return a.choice - b.choice;
  });

  for (const call of calls) {
    if (call.id === null) {
      findings.push(finding("missing_tool_call_id", `Tool call ${call.index ?? "?"} has no id.`, { toolCallIndex: call.index, firstEvent: call.firstEvent }));
    }
    if (call.name === null) {
      findings.push(finding("missing_tool_call_name", `Tool call ${call.index ?? "?"} has no function name.`, { toolCallIndex: call.index, firstEvent: call.firstEvent }));
    }
    if (call.arguments.length > 0) {
      try {
        const parsed = JSON.parse(call.arguments);
        call.argumentsParsed = parsed;
      } catch {
        findings.push(finding("invalid_tool_arguments", `Tool call ${call.index ?? "?"} arguments are not valid JSON.`, { toolCallIndex: call.index }));
      }
    }
  }

  // Indexes are per choice: each choice has its own tool-call sequence starting at 0.
  // Pooling them would let a call in another choice hide a gap in this one.
  const indexesByChoice = new Map();
  for (const c of calls) {
    if (c.index === null) continue;
    if (!indexesByChoice.has(c.choice)) indexesByChoice.set(c.choice, []);
    indexesByChoice.get(c.choice).push(c.index);
  }
  for (const [choiceIndex, indexed] of [...indexesByChoice.entries()].sort((a, b) => a[0] - b[0])) {
    const max = Math.max(...indexed);
    const missing = [];
    for (let i = 0; i <= max; i += 1) if (!indexed.includes(i)) missing.push(i);
    if (missing.length > 0) {
      const where = indexesByChoice.size > 1 ? ` in choice ${choiceIndex}` : "";
      findings.push(finding("tool_call_index_gap", `Tool call indexes are not contiguous${where}; missing: ${missing.join(", ")}.`, { missingIndexes: missing, choice: indexesByChoice.size > 1 ? choiceIndex : undefined }));
    }
  }

  const hasToolCalls = calls.length > 0;
  if (!parallelToolCalls && calls.length > 1) {
    findings.push(finding("too_many_tool_calls", `parallel_tool_calls is false but ${calls.length} tool calls were emitted.`, { toolCallCount: calls.length }));
  }
  const first = calls.find((c) => c.index === 0);
  if (first && (first.id === null || first.name === null)) {
    const laterComplete = calls.some((c) => c.index !== 0 && c.id !== null && c.name !== null);
    if (laterComplete) {
      findings.push(finding("incomplete_first_call_shadows_later", "Tool call 0 is identity-incomplete while a complete later call exists; a client that selects index 0 can drop the valid later call.", { toolCallIndex: 0 }));
    }
  }
  if (hasToolCalls && !finishReasons.includes("tool_calls")) {
    findings.push(finding("finish_reason_missing_for_tool_calls", "Stream emitted tool calls but no finish_reason \"tool_calls\".", { finishReasons }));
  }
  if (!hasToolCalls && finishReasons.includes("tool_calls")) {
    findings.push(finding("finish_reason_tool_calls_without_calls", "Stream used finish_reason \"tool_calls\" but emitted no tool calls.", { finishReasons }));
  }
  if (requireDone && !doneSeen) {
    findings.push(finding("missing_done", "Stream ended without a [DONE] marker."));
  }

  return {
    protocol: "chat",
    ok: findings.length === 0,
    summary: {
      events: events.length,
      chunks,
      done: doneSeen,
      doneCount,
      model,
      id: streamId,
      created,
      text: texts.join(""),
      finishReasons,
      toolCallCount: calls.length,
    },
    toolCalls: calls.map((c) => ({
      index: c.index,
      choice: c.choice,
      id: c.id,
      name: c.name,
      arguments: c.arguments,
      argumentsParsed: c.argumentsParsed,
      events: c.events,
    })),
    findings,
  };
}

export function formatReport(report) {
  const lines = [];
  lines.push(`${report.ok ? "PASS" : "FAIL"} — ${report.summary.chunks} chunk(s), ${report.summary.toolCallCount} tool call(s), ${report.findings.length} finding(s)`);
  for (const f of report.findings) lines.push(`  - ${f.code}: ${f.message}`);
  return lines.join("\n");
}
