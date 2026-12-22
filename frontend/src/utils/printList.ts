/**
 * Opens a list in its own tab, ready to print or save as PDF (A4 landscape, column titles repeated on every page).
 * The tab holds only the list: no menus, no scrolling box that would cut rows off.
 */
export interface PrintColumn { title: string; right?: boolean; nowrap?: boolean; width?: string }
/** One cell: a main line and optional smaller lines under it */
export type PrintCell = string | string[];
export interface PrintList {
  title: string; subtitle: string; summary: string; logo: string;
  columns: PrintColumn[];
  rows: { cells: PrintCell[]; muted?: boolean }[];
  /** cells of the total row, one per column */
  total: string[];
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

export function printListHtml(p: PrintList): string {
  const cls = (c: PrintColumn) => [c.right && "r", c.nowrap && "n"].filter(Boolean).join(" ");
  const cell = (v: PrintCell) => {
    const [main, ...more] = Array.isArray(v) ? v : [v];
    return esc(main) + more.filter(Boolean).map((m) => `<small>${esc(m)}</small>`).join("");
  };
  const line = (cells: string[], tag: "td" | "th") => cells.map((c, i) => `<${tag} class="${cls(p.columns[i])}">${c}</${tag}>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(p.title)}</title><style>
@page { size: A4 landscape; margin: 10mm; }
* { box-sizing: border-box; }
body { font: 11px/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 16px; }
.bar { display: flex; gap: 8px; margin-bottom: 14px; }
.bar button { font: 600 15px Arial, sans-serif; padding: 10px 16px; border-radius: 8px; border: 1px solid #9ca3af; background: #fff; }
.bar button.go { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
header { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 8px; }
header img { height: 44px; max-width: 130px; object-fit: contain; }
h1 { font-size: 17px; margin: 0 0 2px; }
.sum { font-size: 13px; font-weight: 700; margin: 8px 0; }
.wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #9ca3af; padding: 4px 6px; text-align: left; vertical-align: top; }
th { background: #e5e7eb; }
.r { text-align: right; }
.n { white-space: nowrap; }
small { display: block; font-size: 9.5px; color: #555; }
tr.muted td { color: #777; text-decoration: line-through; }
tr.total td { font-weight: 700; background: #f3f4f6; font-size: 12px; }
@media screen { table { min-width: 860px; } }
@media print { body { padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .bar { display: none; } .wrap { overflow: visible; } }
</style></head><body>
<div class="bar"><button class="go" id="go">🖨 Print / Save as PDF</button><button id="close">Close</button></div>
<header><img src="${esc(p.logo)}" alt=""><div><h1>${esc(p.title)}</h1><div>${esc(p.subtitle)}</div></div></header>
<div class="sum">${esc(p.summary)}</div>
<div class="wrap"><table><colgroup>${p.columns.map((c) => `<col${c.width ? ` style="width:${c.width}"` : ""}>`).join("")}</colgroup>
<thead><tr>${line(p.columns.map((c) => esc(c.title)), "th")}</tr></thead>
<tbody>${p.rows.map((r) => `<tr${r.muted ? ' class="muted"' : ""}>${line(r.cells.map(cell), "td")}</tr>`).join("")}
<tr class="total">${line(p.total.map(esc), "td")}</tr></tbody></table></div>
</body></html>`;
}

/** Call straight from a click, or the browser blocks the new tab */
export function openPrintList(p: PrintList) {
  const w = window.open("", "_blank");
  if (!w) throw new Error("The browser blocked the print tab. Allow pop-ups for this site and try again.");
  w.document.open();
  w.document.write(printListHtml(p));
  w.document.close();
  w.document.getElementById("go")?.addEventListener("click", () => w.print());
  w.document.getElementById("close")?.addEventListener("click", () => w.close());
  // print once the logo is there (or has failed), so it is not missing on paper
  const img = w.document.querySelector("img");
  const go = () => w.setTimeout(() => { w.focus(); w.print(); }, 150);
  if (!img || img.complete) go();
  else { img.addEventListener("load", go, { once: true }); img.addEventListener("error", go, { once: true }); }
}
