type LogEvent = { at: string; shift: string; kind: string; job: string; detail: string };

const outcomes = [
  ["verified", "Verified"],
  ["ready", "PR ready"],
  ["escalated", "Escalated"],
  ["rejected", "Rejected"],
  ["recovered", "Recovered"],
] as const;

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// A field must not start another list item, embed an image or supply raw HTML.
function md(text: string): string {
  return escape(text.replace(/[\r\n]+/g, " ↵ ").replace(/[\\`*_{}\[\]()#!|~$]/g, "\\$&"));
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export function render(events: readonly LogEvent[]): { html: string; markdown: string } {
  const shifts = new Map<string, LogEvent[]>();
  const jobs = new Set<string>();
  const metrics = outcomes.map(([kind, label]) => ({ kind, label, ids: new Set<string>() }));
  for (const event of events) {
    const rows = shifts.get(event.shift) ?? [];
    rows.push(event);
    shifts.set(event.shift, rows);
    if (event.job.trim()) {
      jobs.add(event.job);
      metrics.find(m => m.kind === event.kind)?.ids.add(event.job);
    }
  }

  const totals = [count(shifts.size, "shift"), count(jobs.size, "job"), count(events.length, "event")].join(" · ");
  const note = "Outcomes count distinct job IDs across all shifts and can overlap. Only a ready event counts as PR ready.";
  const markdown = ["# Morning Briefing · NightProof", "", totals, ""];
  const cards = metrics.map(({ kind, label, ids }) => {
    const names = [...ids];
    markdown.push(`- **${label}: ${ids.size}**${ids.size ? ` — ${names.map(md).join(", ")}` : ""}`);
    return `<div class="${kind}"><dt>${label}</dt><dd>${ids.size}</dd>${ids.size ? `<dd class="names">${names.map(escape).join(" · ")}</dd>` : ""}</div>`;
  });
  markdown.push("", note, "", "## Timeline", "");

  const timeline: string[] = [];
  for (const [shift, rows] of shifts) {
    const heading = shift ? `Shift ${shift}` : "Unspecified shift";
    markdown.push(`### ${md(heading)}`, "");
    const items = rows.map(({ at, job, kind, detail }) => {
      markdown.push(`- ${md(at)} · **${md(kind)}**${job ? ` · ${md(job)}` : ""}${detail ? ` — ${md(detail)}` : ""}`);
      // Only known event kinds can select a style. Keep every step in the log.
      const tone = metrics.find(m => m.kind === kind)?.kind ?? "step";
      return `<li><span class="at">${escape(at)}</span><strong class="${tone}">${escape(kind)}</strong><div>${job ? `<b>${escape(job)}</b>` : ""}${detail ? `<p>${escape(detail)}</p>` : ""}</div></li>`;
    });
    markdown.push("");
    timeline.push(`<section><h3>${escape(heading)}</h3><ol>${items.join("\n")}</ol></section>`);
  }
  if (!events.length) {
    markdown.push("No events recorded.", "");
    timeline.push("<section><p>No events recorded.</p></section>");
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Morning Briefing · NightProof</title>
<style>${style}</style>
</head>
<body><main>
<header><div class="brand">NightProof</div><h1>Morning Briefing</h1><p>${totals}</p></header>
<dl>${cards.join("\n")}</dl>
<p class="note">${note}</p>
<h2>Timeline</h2>
${timeline.join("\n")}
</main></body>
</html>`;
  return { html, markdown: markdown.join("\n") };
}

const style = `
* { box-sizing:border-box }
body { margin:0; background:#0b1120; color:#f3f6fc; font:16px/1.55 system-ui,sans-serif }
main { max-width:1120px; margin:auto; padding:clamp(20px,5vw,64px) 5%; overflow-wrap:anywhere }
h1,h2,h3,p,dd,ol { margin:0 }
.brand { color:#82e3d7; text-transform:uppercase; letter-spacing:.18em; font-size:.8rem; font-weight:750 }
.brand::before { content:''; display:inline-block; width:1em; height:1em; margin-right:.7em; vertical-align:-.1em; border-radius:50%; box-shadow:inset .35em -.18em #82e3d7 }
h1 { margin:.25em 0 .12em; font-size:clamp(2rem,5vw,3.65rem); line-height:1.14; letter-spacing:-.045em }
p,.at,.names { color:#bbcadf }
dl { margin:2rem 0 .8rem; display:grid; grid-template-columns:repeat(5,1fr); gap:.75rem }
dl div,section { border:1px solid #29364d; background:#131e31; border-radius:14px; padding:1.1rem }
.verified { --tone:#7ee6bc } .ready { --tone:#9cc4ff } .escalated { --tone:#ffd08a }
.rejected { --tone:#ffa3b1 } .recovered { --tone:#cdb4ff } .step { --tone:#c4d1e4 }
dt,strong { color:var(--tone); font-size:.87rem; font-weight:650 }
dd { font-size:2rem; font-weight:650; font-variant-numeric:tabular-nums }
.names,.at { font: .82rem/1.55 ui-monospace,monospace }
.note { font-size:.87rem; color:#9eafc8 }
h2 { margin:2.5rem 0 1rem; letter-spacing:-.03em }
h3 { padding-bottom:.9rem; font-size:1rem }
section { margin-bottom:1rem; padding:1.2rem 1.4rem }
ol { list-style:none; padding:0 }
li { display:grid; grid-template-columns:13rem 8rem 1fr; gap:1.25rem; border-top:1px solid #29364d; padding:1rem 0; align-items:baseline }
li:last-child { padding-bottom:0 }
li p { font-size:.93rem; white-space:pre-wrap }
@media(max-width:800px) {
  dl { grid-template-columns:repeat(2,1fr) }
  li { grid-template-columns:1fr auto; gap:.4rem }
  li div { grid-column:1/-1 }
}
@media print {
  body,dl div,section { background:white; color:black }
  p,.at,.brand,dt,strong,.note,.names { color:#333 }
  li,dl div { break-inside:avoid }
}`;
