import { parseSSE } from "./sse.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === "string" && v.length > 0;

function finding(code, message, extra = {}) {
  return { code, severity: "error", message, ...extra };
}

/**
 * Detect whether an SSE capture is an OpenAI chat-completions stream or a
 * Responses API event stream. Defaults to "chat" when no event identifies it.
 * @param {string} sseText
 * @returns {"chat"|"responses"}
 */
export function detectProtocol(sseText) {
  for (const event of parseSSE(sseText)) {
    if (event.data === "[DONE]") continue;
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      continue;
    }
    if (isObject(payload) && typeof payload.type === "string" && payload.type.startsWith("response.")) {
      return "responses";
    }
    if (isObject(payload) && Array.isArray(payload.choices)) return "chat";
  }
  return "chat";
}

function findItem(items, itemId, outputIndex) {
  if (isNonEmptyString(itemId)) {
    for (const item of items.values()) if (item.itemId === itemId) return item;
  }
  if (Number.isInteger(outputIndex)) {
    for (const item of items.values()) if (item.outputIndex === outputIndex) return item;
  }
  return null;
}

function ensureItem(items, key, outputIndex, type) {
  if (!items.has(key)) {
    items.set(key, {
      key,
      itemId: null,
      callId: null,
      name: null,
      type: type ?? null,
      outputIndex: Number.isInteger(outputIndex) ? outputIndex : null,
      arguments: "",
      deltaArguments: "",
      doneArguments: null,
      added: false,
      done: false,
      firstEvent: null,
    });
  }
  return items.get(key);
}

/**
 * Analyze an OpenAI Responses API streaming event capture.
 * Deterministic: no network, no model, no provider calls.
 * @param {string} sseText
 * @param {{requireTerminal?: boolean}} [options]
 */
export function analyzeResponsesStream(sseText, options = {}) {
  const requireTerminal = options.requireTerminal !== false;
  const events = parseSSE(sseText);
  const findings = [];
  const items = new Map();
  const outputIndexOwner = new Map();
  const callIdOwner = new Map();
  const texts = [];
  let terminalSeen = false;
  let terminalCount = 0;
  let terminalType = null;
  let chunks = 0;
  let response = null;
  let model = null;
  let responseId = null;
  let created = null;

  const rememberResponse = (value) => {
    if (!isObject(value)) return;
    if (!response) response = value;
    if (typeof value.model === "string" && model === null) model = value.model;
    if (typeof value.id === "string" && responseId === null) responseId = value.id;
    if (Number.isInteger(value.created_at) && created === null) created = value.created_at;
  };

  const registerCallId = (item, callId, event) => {
    if (!isNonEmptyString(callId)) return;
    if (item.callId === null) {
      item.callId = callId;
      const owner = callIdOwner.get(callId);
      if (owner && owner !== item.key) {
        findings.push(finding("duplicate_tool_call_id", `Tool call call_id "${callId}" is used by more than one output item.`, { eventIndex: event.index, toolCallId: callId }));
      } else {
        callIdOwner.set(callId, item.key);
      }
    } else if (item.callId !== callId) {
      findings.push(finding("conflicting_tool_call_id", `Output item ${item.itemId ?? item.outputIndex ?? "?"} changed call_id from "${item.callId}" to "${callId}".`, { eventIndex: event.index, toolCallIndex: item.outputIndex }));
    }
  };

  const registerName = (item, name, event) => {
    if (!isNonEmptyString(name)) return;
    if (item.name === null) item.name = name;
    else if (item.name !== name) {
      findings.push(finding("conflicting_tool_call_name", `Output item ${item.itemId ?? item.outputIndex ?? "?"} changed function name from "${item.name}" to "${name}".`, { eventIndex: event.index, toolCallIndex: item.outputIndex }));
    }
  };

  for (const event of events) {
    if (terminalSeen) {
      findings.push(finding("event_after_terminal", `Event ${event.index} arrived after ${terminalType}.`, { eventIndex: event.index, line: event.line, terminalType }));
    }
    if (event.data === "[DONE]") continue;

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
    const type = chunk.type;
    if (!isNonEmptyString(type)) {
      findings.push(finding("invalid_chunk_shape", `Event ${event.index} has no event type.`, { eventIndex: event.index }));
      continue;
    }

    if (type === "response.created" || type === "response.in_progress") {
      rememberResponse(chunk.response);
      continue;
    }

    if (type === "response.completed" || type === "response.failed" || type === "response.incomplete") {
      terminalCount += 1;
      if (terminalCount > 1) {
        findings.push(finding("duplicate_terminal_event", `Terminal event ${type} appeared more than once.`, { eventIndex: event.index }));
      }
      terminalSeen = true;
      terminalType = type;
      rememberResponse(chunk.response);
      if (type === "response.failed") {
        findings.push(finding("response_failed", "Response ended with response.failed.", { eventIndex: event.index }));
      }
      continue;
    }

    if (type === "response.output_item.added") {
      const item = chunk.item;
      const outputIndex = chunk.output_index;
      if (!isObject(item)) {
        findings.push(finding("invalid_output_item", `Event ${event.index} has no output item object.`, { eventIndex: event.index }));
        continue;
      }
      if (!Number.isInteger(outputIndex) || outputIndex < 0) {
        findings.push(finding("missing_tool_call_index", `Event ${event.index} output item has no non-negative output_index.`, { eventIndex: event.index }));
      }
      const key = isNonEmptyString(item.id) ? `id:${item.id}` : `o:${outputIndex}`;
      const record = ensureItem(items, key, outputIndex, item.type);
      record.added = true;
      record.firstEvent = record.firstEvent ?? event.index;
      if (isNonEmptyString(item.id)) record.itemId = item.id;
      if (isNonEmptyString(item.type)) record.type = item.type;
      if (Number.isInteger(outputIndex)) {
        const owner = outputIndexOwner.get(outputIndex);
        if (owner && owner !== key) {
          findings.push(finding("duplicate_output_index", `output_index ${outputIndex} is used by more than one output item.`, { eventIndex: event.index, toolCallIndex: outputIndex }));
        } else {
          outputIndexOwner.set(outputIndex, key);
        }
      }
      if (item.type === "function_call") {
        registerCallId(record, item.call_id, event);
        registerName(record, item.name, event);
        if (typeof item.arguments === "string") record.arguments = item.arguments;
      }
      continue;
    }

    if (type === "response.output_item.done") {
      const item = chunk.item;
      const outputIndex = chunk.output_index;
      if (!isObject(item)) {
        findings.push(finding("invalid_output_item", `Event ${event.index} has no output item object.`, { eventIndex: event.index }));
        continue;
      }
      let record = findItem(items, item.id, outputIndex);
      if (!record) {
        findings.push(finding("output_item_done_without_added", `Event ${event.index} finished an output item that was never added.`, { eventIndex: event.index, toolCallIndex: outputIndex }));
        const key = isNonEmptyString(item.id) ? `id:${item.id}` : `o:${outputIndex}`;
        record = ensureItem(items, key, outputIndex, item.type);
        record.firstEvent = event.index;
      }
      record.done = true;
      if (isNonEmptyString(item.id)) record.itemId = item.id;
      if (isNonEmptyString(item.type)) record.type = item.type;
      if (Number.isInteger(outputIndex)) record.outputIndex = outputIndex;
      if (item.type === "function_call") {
        registerCallId(record, item.call_id, event);
        registerName(record, item.name, event);
        if (typeof item.arguments === "string") record.arguments = item.arguments;
      }
      continue;
    }

    if (type === "response.function_call_arguments.delta" || type === "response.function_call_arguments.done") {
      const record = findItem(items, chunk.item_id, chunk.output_index);
      if (!record) {
        findings.push(finding("unknown_output_item", `Event ${event.index} references an output item that was not added.`, { eventIndex: event.index, toolCallIndex: chunk.output_index }));
        continue;
      }
      if (record.type !== "function_call") {
        findings.push(finding("unexpected_arguments_delta", `Event ${event.index} sends function-call arguments for a ${record.type ?? "non-function"} item.`, { eventIndex: event.index, toolCallIndex: record.outputIndex }));
        continue;
      }
      if (type.endsWith(".delta")) {
        if (typeof chunk.delta === "string") {
          record.deltaArguments += chunk.delta;
          record.arguments += chunk.delta;
        }
      } else if (typeof chunk.arguments === "string") {
        record.doneArguments = chunk.arguments;
        if (record.deltaArguments.length > 0 && record.doneArguments !== record.deltaArguments) {
          findings.push(finding("arguments_done_mismatch", `Event ${event.index} arguments.done differs from the concatenated deltas.`, { eventIndex: event.index, toolCallIndex: record.outputIndex }));
        }
        record.arguments = chunk.arguments;
      }
      continue;
    }

    if (type === "response.output_text.delta" && typeof chunk.delta === "string") {
      texts.push(chunk.delta);
      continue;
    }

    if (type === "response.output_text.done" && typeof chunk.text === "string") {
      if (texts.length === 0) texts.push(chunk.text);
    }
  }

  const calls = [...items.values()].filter((item) => item.type === "function_call").sort((a, b) => {
    if (a.outputIndex === null && b.outputIndex === null) return 0;
    if (a.outputIndex === null) return 1;
    if (b.outputIndex === null) return -1;
    return a.outputIndex - b.outputIndex;
  });

  for (const call of calls) {
    if (call.callId === null) {
      findings.push(finding("missing_tool_call_id", `Function call ${call.outputIndex ?? "?"} has no call_id.`, { toolCallIndex: call.outputIndex, firstEvent: call.firstEvent }));
    }
    if (call.name === null) {
      findings.push(finding("missing_tool_call_name", `Function call ${call.outputIndex ?? "?"} has no function name.`, { toolCallIndex: call.outputIndex, firstEvent: call.firstEvent }));
    }
    if (call.itemId === null) {
      findings.push(finding("missing_output_item_id", `Function call ${call.outputIndex ?? "?"} has no output item id.`, { toolCallIndex: call.outputIndex, firstEvent: call.firstEvent }));
    }
    if (call.outputIndex === null) {
      findings.push(finding("missing_tool_call_index", `Function call ${call.itemId ?? "?"} has no output_index.`, { toolCallIndex: null, firstEvent: call.firstEvent }));
    }
    if (!call.done) {
      findings.push(finding("missing_output_item_done", `Function call ${call.outputIndex ?? "?"} was added but never finished with response.output_item.done.`, { toolCallIndex: call.outputIndex }));
    }
    if (call.arguments.length > 0) {
      try {
        call.argumentsParsed = JSON.parse(call.arguments);
      } catch {
        findings.push(finding("invalid_tool_arguments", `Function call ${call.outputIndex ?? "?"} arguments are not valid JSON.`, { toolCallIndex: call.outputIndex }));
      }
    }
  }

  if (requireTerminal && !terminalSeen) {
    findings.push(finding("missing_terminal_event", "Stream ended without response.completed, response.failed, or response.incomplete."));
  }

  return {
    protocol: "responses",
    ok: findings.length === 0,
    summary: {
      events: events.length,
      chunks,
      done: terminalSeen,
      doneCount: terminalCount,
      model,
      id: responseId,
      created,
      text: texts.join(""),
      finishReasons: terminalType ? [terminalType] : [],
      toolCallCount: calls.length,
    },
    toolCalls: calls.map((c) => ({
      index: c.outputIndex,
      id: c.callId,
      itemId: c.itemId,
      name: c.name,
      arguments: c.arguments,
      argumentsParsed: c.argumentsParsed,
      events: c.added && c.done ? 2 : 1,
    })),
    findings,
  };
}
