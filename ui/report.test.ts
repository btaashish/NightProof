import assert from "node:assert/strict";
import { test } from "node:test";
import { render } from "./report.js";

function entry(kind: string, job = "job-a", shift = "night-1", detail = "") {
  return { at: "2026-01-01T01:23:45Z", shift, kind, job, detail };
}

test("an empty log produces an offline briefing without invented activity", () => {
  const { html, markdown } = render([]);
  for (const report of [html, markdown]) {
    assert.match(report, /Morning Briefing/);
    assert.match(report, /0 shifts · 0 jobs · 0 events/);
    assert.match(report, /No events recorded\./);
  }
  assert.doesNotMatch(html, /<li>|<(?:script|link|iframe|img)\b|@import|url\(/i);
  assert.match(html, /default-src 'none'/);
});

test("counts unique jobs, not attempts, and does not infer PR readiness", () => {
  const { html, markdown } = render([
    entry("started", ""), entry("rejected"), entry("rejected"), entry("recovered"),
    entry("verified"), entry("verified"), entry("escalated", "job-b"), entry("finished", ""),
  ]);
  assert.match(markdown, /1 shift · 2 jobs · 8 events/);
  for (const label of ["Verified", "Rejected", "Recovered", "Escalated"]) {
    assert.ok(markdown.includes(`**${label}: 1**`));
    assert.ok(html.includes(`<dt>${label}</dt><dd>1</dd>`));
  }
  assert.match(markdown, /PR ready: 0/);
  assert.match(html, /<dt>PR ready<\/dt><dd>0<\/dd>/);
});

test("groups shifts in first-seen order and retains every step in log order within each shift", () => {
  const events = Object.freeze([
    entry("scout", "job-a", "night-2", "first step"),
    entry("ready", "job-b", "night-1", "second shift"),
    entry("constructor", "job-a", "night-2", "custom step"),
    entry("ready", "job-b", "night-2", "repeat ready"),
  ]);
  const { html, markdown } = render(events);
  for (const report of [html, markdown]) {
    assert.match(report, /2 shifts · 2 jobs · 4 events/);
    assert.match(report, /Shift night-2.*01:23:45Z.*scout.*first step.*constructor.*custom step.*repeat ready.*Shift night-1.*second shift/s);
  }
  assert.match(markdown, /PR ready: 1\*\* — job-b/);
  assert.match(markdown, /Verified: 0/);
});

test("untrusted event fields cannot inject HTML, Markdown images or additional headings", () => {
  const { html, markdown } = render([{
    shift: "<svg onload=alert(1)>", at: "<iframe>", job: "<img src=x>",
    kind: '\"><script>', detail: "A & B </style> ![x](https://example.org)\r\n# fake `code`",
  }]);
  for (const report of [html, markdown]) {
    assert.doesNotMatch(report, /<(?:iframe|svg|img|script)\b/i);
    assert.match(report, /&lt;img src=x&gt;/);
    assert.match(report, /A &amp; B &lt;\/style&gt;/);
  }
  assert.doesNotMatch(markdown, /!\[x\]|^# fake/m);
  assert.ok(markdown.includes("\\!\\[x\\]\\(https://example.org\\)"));
  assert.ok(markdown.includes("↵ \\# fake \\`code\\`"));
});
