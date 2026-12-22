/**
 * Opens a list in its own tab, ready to print or save as PDF (A4 landscape, column titles repeated on every page).
 * The tab holds only the list: no menus, no scrolling box that would cut rows off.
 * Printing starts from the button in the tab, so the text above the signatures can be read and corrected first.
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
  /** what the people below accept by signing; can be changed in the tab before printing */
  statement?: string;
  /** names that sign at the end, one box each */
  signatures?: string[];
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
@page { size: A4 landscape; margin: 10mm 10mm 13mm; @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 9px Arial, sans-serif; } }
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
.sign { break-inside: avoid; margin-top: 18px; }
.sign h2 { font-size: 13px; margin: 0 0 4px; }
.sign p { font-size: 12px; line-height: 1.5; margin: 0; white-space: pre-line; }
.sign p:empty { display: none; }
.hint { color: #6b7280; margin-top: 4px; }
.boxes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 14px; }
.box { break-inside: avoid; }
.box .space { height: 58px; border-bottom: 1px solid #111; }
.box b { display: block; font-size: 12px; margin-top: 4px; }
.box .date { margin-top: 10px; }
tr.muted td { color: #777; text-decoration: line-through; }
tr.total td { font-weight: 700; background: #f3f4f6; font-size: 12px; }
@media screen { table { min-width: 980px; } .sign p { border: 1px dashed #9ca3af; border-radius: 6px; padding: 8px; } }
@media screen and (max-width: 600px) { .boxes { grid-template-columns: 1fr; gap: 14px; } }
@media print { body { padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .bar, .hint { display: none; } .wrap { overflow: visible; padding: 0 1px; } }
</style></head><body>
<div class="bar"><button class="go" id="go" onclick="window.print()">🖨 Print / Save as PDF</button><button id="close" onclick="window.close()">Close</button></div>
<header><img src="${esc(p.logo)}" alt=""><div><h1>${esc(p.title)}</h1><div>${esc(p.subtitle)}</div></div></header>
<div class="sum">${esc(p.summary)}</div>
<div class="wrap"><table><colgroup>${p.columns.map((c) => `<col${c.width ? ` style="width:${c.width}"` : ""}>`).join("")}</colgroup>
<thead><tr>${line(p.columns.map((c) => esc(c.title)), "th")}</tr></thead>
<tbody>${p.rows.map((r) => `<tr${r.muted ? ' class="muted"' : ""}>${line(r.cells.map(cell), "td")}</tr>`).join("")}
<tr class="total">${line(p.total.map(esc), "td")}</tr></tbody></table></div>
${p.signatures?.length ? `<section class="sign">${p.statement ? `<h2>Acceptance</h2><p contenteditable="true">${esc(p.statement)}</p><div class="hint">Tap the text to correct it before printing.</div>` : ""}
<div class="boxes">${p.signatures.map((n) => `<div class="box"><div class="space"></div><b>${esc(n)}</b>Partner · Signature<div class="date">Date: ____ / ____ / ________</div></div>`).join("")}</div></section>` : ""}
</body></html>`;
}

/**
 * Call straight from a click, or the browser blocks the new tab.
 * The tab gets a real document of its own (a blob address). An empty tab filled by script goes blank in Safari when the
 * browser reloads it, on screen and on paper. The address is kept as long as the app is open, so a reload still works.
 */
export function openPrintList(p: PrintList) {
  const url = URL.createObjectURL(new Blob([printListHtml(p)], { type: "text/html;charset=utf-8" }));
  if (!window.open(url, "_blank")) {
    URL.revokeObjectURL(url);
    throw new Error("The browser blocked the print tab. Allow pop-ups for this site and try again.");
  }
}
