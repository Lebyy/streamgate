import { analyzeChatStream } from "../src/analyzer.js";
import { analyzeResponsesStream, detectProtocol } from "../src/responses.js";

const $ = (id) => document.getElementById(id);
const streamEl = $("stream");
const verdictEl = $("verdict");
const summaryEl = $("summary");
const toolcallsEl = $("toolcalls");
const findingsEl = $("findings");
const rawEl = $("raw");
const statusEl = $("status");
const copyBtn = $("copy");
let lastReport = null;

function cell(label, value) {
  return `<div class="cell"><span>${label}</span><strong title="${String(value).replaceAll('"', '&quot;')}">${value}</strong></div>`;
}

function render(report) {
  lastReport = report;
  verdictEl.textContent = report.ok ? "PASS" : "FAIL";
  verdictEl.className = `verdict ${report.ok ? "pass" : "fail"}`;
  const s = report.summary;
  summaryEl.innerHTML = [
    cell("protocol", report.protocol ?? "chat"),
    cell("chunks", s.chunks),
    cell("tool calls", s.toolCallCount),
    cell("done", s.done ? "yes" : "no"),
    cell("model", s.model ?? "—"),
    cell("finish", s.finishReasons.join(", ") || "—"),
    cell("events", s.events),
  ].join("");

  if (report.toolCalls.length === 0) {
    toolcallsEl.innerHTML = `<p class="muted">No tool calls in this stream.</p>`;
  } else {
    toolcallsEl.innerHTML = report.toolCalls.map((c) => `
      <div class="toolcall">
        <div class="top"><span>#${c.index ?? "?"} ${c.name ?? "(no name)"}</span><span>${c.id ?? "no id"}</span></div>
        <code>${escapeHtml(c.arguments || "{}")}</code>
      </div>`).join("");
  }

  if (report.findings.length === 0) {
    findingsEl.innerHTML = `<li class="muted">No findings.</li>`;
  } else {
    findingsEl.innerHTML = report.findings.map((f) => `<li><b>${f.code}</b><span>${escapeHtml(f.message)}</span></li>`).join("");
  }
  rawEl.textContent = JSON.stringify(report, null, 2);
  statusEl.textContent = report.ok ? "Conforming stream." : `${report.findings.length} finding(s).`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function analyze() {
  try {
    const protocol = detectProtocol(streamEl.value);
    render(protocol === "responses" ? analyzeResponsesStream(streamEl.value) : analyzeChatStream(streamEl.value));
  } catch (error) {
    statusEl.textContent = `Error: ${error.message}`;
  }
}

$("analyze").addEventListener("click", analyze);
copyBtn.addEventListener("click", async () => {
  if (!lastReport) analyze();
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastReport, null, 2));
    statusEl.textContent = "JSON copied.";
  } catch {
    statusEl.textContent = "Clipboard unavailable; select the raw JSON below.";
  }
});

document.querySelectorAll("[data-sample]").forEach((button) => {
  button.addEventListener("click", async () => {
    try {
      const response = await fetch(`../fixtures/${button.dataset.sample}`);
      streamEl.value = await response.text();
      analyze();
      statusEl.textContent = `Loaded ${button.dataset.sample}.`;
    } catch (error) {
      statusEl.textContent = `Could not load sample: ${error.message}`;
    }
  });
});

analyze();
