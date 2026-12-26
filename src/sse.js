/**
 * Parse a Server-Sent Events stream into events.
 * Handles comments, multi-line data, CRLF, and an unterminated final event.
 * @param {string} text
 * @returns {Array<{event:string,data:string,id:string|null,retry:number|null,index:number,line:number}>}
 */
export function parseSSE(text) {
  if (typeof text !== "string") throw new TypeError("SSE input must be a string");
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const events = [];
  let data = [];
  let event = "message";
  let id = null;
  let retry = null;
  let startLine = 0;

  const dispatch = (line) => {
    if (data.length === 0 && event === "message" && id === null && retry === null) return;
    events.push({
      event,
      data: data.join("\n"),
      id,
      retry,
      index: events.length,
      line: startLine || line,
    });
    data = [];
    event = "message";
    id = null;
    retry = null;
    startLine = 0;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw === "") {
      dispatch(i + 1);
      continue;
    }
    if (raw.startsWith(":")) continue;
    const colon = raw.indexOf(":");
    const field = colon === -1 ? raw : raw.slice(0, colon);
    let value = colon === -1 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (startLine === 0) startLine = i + 1;
    if (field === "data") data.push(value);
    else if (field === "event") event = value || "message";
    else if (field === "id") id = value;
    else if (field === "retry") {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 0) retry = n;
    }
  }
  dispatch(lines.length);
  return events;
}

/** @param {string} text */
export function splitSSEEvents(text) {
  return parseSSE(text).map((e) => e.data);
}
