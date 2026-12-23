/** Merges the audit runs into one Markdown table and one HTML report. Usage: node scripts/perf/report.mjs <out.md> <out.html> */
import fs from "node:fs";
import path from "node:path";
import { RESULTS } from "./config.mjs";
import { SCREENS } from "./screens.mjs";

const read = (name) => {
  const f = path.join(RESULTS, name, "results.json");
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [];
};
const key = (s) => `${s.group}/${s.name}`;
const found = new Map();
// Later sets replace earlier ones: the re-runs were taken on a quieter machine.
for (const set of [
  "full",
  "full-deposit",
  "rerun-reg",
  "rerun-today",
  "rerun-lots",
])
  for (const row of read(set)) found.set(key(row), row);
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const rows = SCREENS.map((s) => {
  const runs = found.get(key(s)).runs.filter((r) => !r.error);
  const m = (phase, fn) => median(runs.map((r) => fn(r[phase])));
  const done = (r) => Math.max(r.ready, r.lcp);
  return {
    ...s,
    ready: m("cold", (r) => r.ready) / 1000,
    done: m("cold", done) / 1000,
    warm: m("warm", (r) => r.ready) / 1000,
    mb: m("cold", (r) => r.kb) / 1024,
    cls: m("cold", (r) => r.cls),
    tbt: m("cold", (r) => r.tbt),
    requests: m("cold", (r) => r.requests),
    runs: runs.length,
  };
});
const [md, html] = process.argv.slice(2);
const groups = [...new Set(rows.map((r) => r.group))];
fs.writeFileSync(
  md,
  `# Mobile audit, 2026-12-24

Lab test of the production build on a separate test backend, 375 x 812, 4x CPU slowdown, Lighthouse-style slow 4G. Medians of three runs. First visit = empty cache. Ready = real content shown, no loader. Finished = ready and the largest photo or text shown. Shift = cumulative layout shift (good is 0.1 or less, poor is over 0.25). Scripts: \`scripts/perf/\`.

${groups
  .map(
    (g) =>
      `## ${g}\n\n| Screen | First visit: ready | First visit: finished | Repeat visit: ready | Download | Shift | Blocked |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: |\n${rows
        .filter((r) => r.group === g)
        .map(
          (r) =>
            `| ${r.name} | ${r.ready.toFixed(1)} s | ${r.done.toFixed(1)} s | ${r.warm.toFixed(1)} s | ${r.mb.toFixed(1)} MB | ${r.cls.toFixed(2)} | ${Math.round(r.tbt)} ms |`
        )
        .join("\n")}`
  )
  .join("\n\n")}
`
);
const max = Math.ceil(Math.max(...rows.map((r) => r.done)));
const pct = (x) => ((x / max) * 100).toFixed(1);
fs.writeFileSync(
  html,
  `<!doctype html><html><head><meta charset="utf-8"><style>
.key{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px;color:var(--muted-foreground);margin:0 0 10px}.key i{display:inline-block;width:14px;height:8px;border-radius:2px;margin-right:6px;background:var(--chart-1)}.key i.l{opacity:.35}
.wrap{overflow-x:auto}table{width:100%;min-width:600px;border-collapse:collapse;font-size:13px}th{font-weight:500;color:var(--muted-foreground);text-align:right;padding:6px 8px;border-bottom:1px solid var(--border);vertical-align:bottom}th:first-child,td:first-child{text-align:left;padding-left:0}td{padding:5px 8px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--border)}tr.g td{font-weight:600;padding-top:16px}td.b{width:32%;text-align:left}.t{position:relative;height:10px}.t span{position:absolute;left:0;top:0;height:10px;border-radius:0 3px 3px 0;background:var(--chart-1)}.t .l{opacity:.35}tbody tr:not(.g):hover{background:var(--muted)}
</style></head><body><div class="key"><span><i></i>Content ready</span><span><i class="l"></i>Until the largest photo or text shows</span></div><div class="wrap"><table><thead><tr><th>Screen</th><th style="text-align:left">First visit, 0 to ${max} s</th><th>Ready</th><th>Finished</th><th>Repeat visit</th><th>Download</th><th>Layout shift</th></tr></thead><tbody>${groups
    .map(
      (g) =>
        `<tr class="g"><td colspan="7">${g}</td></tr>${rows
          .filter((r) => r.group === g)
          .map(
            (r) =>
              `<tr title="${r.name}: ready ${r.ready.toFixed(1)} s, finished ${r.done.toFixed(1)} s, ${r.requests} requests"><td>${r.name}</td><td class="b"><div class="t"><span class="l" style="width:${pct(r.done)}%"></span><span style="width:${pct(r.ready)}%"></span></div></td><td>${r.ready.toFixed(1)} s</td><td>${r.done.toFixed(1)} s</td><td>${r.warm.toFixed(1)} s</td><td>${r.mb.toFixed(1)} MB</td><td>${r.cls.toFixed(2)}</td></tr>`
          )
          .join("")}`
    )
    .join("")}</tbody></table></div></body></html>`
);
for (const g of groups) {
  const r = rows.filter((x) => x.group === g);
  const mid = (k) => median(r.map((x) => x[k])).toFixed(1);
  console.log(
    g,
    r.length,
    "ready",
    mid("ready"),
    "done",
    mid("done"),
    "warm",
    mid("warm"),
    "range",
    Math.min(...r.map((x) => x.ready)).toFixed(1),
    Math.max(...r.map((x) => x.ready)).toFixed(1),
    "warm range",
    Math.min(...r.map((x) => x.warm)).toFixed(1),
    Math.max(...r.map((x) => x.warm)).toFixed(1)
  );
}
console.log(
  "total",
  rows.length,
  "| cls >0.25:",
  rows
    .filter((r) => r.cls > 0.25)
    .map((r) => `${r.name} ${r.cls.toFixed(2)}`)
    .join(", ")
);
console.log(
  "runs <3:",
  rows
    .filter((r) => r.runs < 3)
    .map(key)
    .join(", ") || "none",
  "| tbt max",
  Math.max(...rows.map((r) => r.tbt)).toFixed(0)
);
console.log(
  "slowest finished:",
  [...rows]
    .sort((a, b) => b.done - a.done)
    .slice(0, 7)
    .map((r) => `${r.name} ${r.done.toFixed(1)}s ${r.mb.toFixed(1)}MB`)
    .join(", ")
);
