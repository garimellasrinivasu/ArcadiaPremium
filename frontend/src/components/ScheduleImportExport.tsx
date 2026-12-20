import { useState } from "react";
import { villaConstructionService, type ScheduleImportResult } from "../services/villaConstructionService";
import { CONSTRUCTION_PHASES, ARCADIA_CLUSTERS } from "../pages/MasterPlanPage";
import type { PlotDef } from "../data/kalpavrukshaPlots";
import { downloadBytes, loadSheetJS } from "../utils/sheetjs";

/** Column headings that map to each stage (as in the cluster schedule sheets and the app's own export). */
const PHASE_ALIASES: Record<string, string[]> = {
  EXCAVATION: ["excavation", "earthwork", "earth work"],
  PCC: ["pcc"],
  FOOTINGS: ["footings", "footing"],
  NECK_COLUMNS: ["neck columns", "neck column"],
  BACK_FILLING_COMPACTION: ["back filling", "backfilling", "back filling & compaction", "back filling and compaction"],
  PLINTH_BEAM: ["plinth beam", "plinth beams"],
  COLUMNS: ["ground floor columns", "ground floor column", "columns"],
  GROUND_FLOOR_SLAB: ["ground floor slab"],
  FIRST_FLOOR_COLUMNS: ["first floor columns", "first floor column"],
  FIRST_FLOOR_SLAB: ["first floor slab"],
  SECOND_FLOOR_COLUMNS: ["second floor columns", "second floor column"],
  SECOND_FLOOR_SLAB: ["second floor slab"],
};
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z&]+/g, " ").trim();
const phaseForHeader = (h: unknown) => {
  const n = norm(h);
  return Object.keys(PHASE_ALIASES).find((k) => PHASE_ALIASES[k].includes(n));
};
const NOT_UPDATED = "(not updated)";
const clusterOf = (villa: number) => {
  const i = ARCADIA_CLUSTERS.findIndex((c) => c.villas.includes(villa));
  return i >= 0 ? `C${i + 1}` : "";
};
const pad = (n: number) => String(n).padStart(2, "0");

/** Working days each stage takes after the previous stage's date (Excavation has none: it is typed). */
const STAGE_DAYS: Record<string, number> = {
  PCC: 2, FOOTINGS: 3, NECK_COLUMNS: 2, BACK_FILLING_COMPACTION: 15, PLINTH_BEAM: 7, COLUMNS: 10,
  GROUND_FLOOR_SLAB: 10, FIRST_FLOOR_COLUMNS: 7, FIRST_FLOOR_SLAB: 10, SECOND_FLOOR_COLUMNS: 7, SECOND_FLOOR_SLAB: 10,
};
const WEEKEND = "0000001"; // Mon..Sun, 1 = off: every Sunday off
const HOLIDAY_LAST_ROW = 104;
const WEEKEND_REF = "Settings!$B$2";
const HOLIDAYS_REF = `Settings!$B$5:$B$${HOLIDAY_LAST_ROW}`;
const TEXT_FMT = "@"; // stage cells hold DD-MM-YYYY as text, so Excel never swaps day and month
const DATE_FMT = "dd-mm-yyyy;;"; // hides the 0 of an empty holiday row
/** Excel formula that reads a cell holding DD-MM-YYYY text (or D-M-YYYY, / or . also allowed), or a real date, as a date. */
const dateOf = (ref: string) => {
  const q = `SUBSTITUTE(SUBSTITUTE(TRIM(${ref}),"/","-"),".","-")`;
  const d1 = `FIND("-",${q})`;
  const d2 = `FIND("-",${q},${d1}+1)`;
  return `IF(ISNUMBER(${ref}),${ref},DATE(--RIGHT(${q},4),--MID(${q},${d1}+1,${d2}-${d1}-1),--LEFT(${q},${d1}-1)))`;
};
const HOW_TO = [
  "1. On the Schedule sheet, row 2 holds the working days each stage takes. Change a number there and every villa moves.",
  "2. For each villa, type the date of its first open stage (the first column that is not 'Completed') as DD-MM-YYYY, e.g. 08-11-2026 = 8 November.",
  "3. Every later stage shows =NextDate: the previous stage's date + this stage's working days (row 2), skipping Sundays and the holidays listed here.",
  "4. To fix one stage by hand, type a date over it — the stages after it follow your date.",
  "5. Write 'Completed' in a stage that is done. Leave a cell empty if there is no date yet.",
  "6. Save the file and use '⬆ Import schedule' in Work Execution Updates. Each date becomes that stage's planned date.",
];
/** yyyy-MM-dd → Excel date number (days since 30-12-1899). */
const toSerial = (iso: string) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000);
const serialToDmy = (n: number) => { const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000); return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`; };
/** Same as WORKDAY.INTL(start, days, "0000001") with no holidays: Sundays are skipped. */
function addWorkingDays(serial: number, days: number) {
  let d = serial;
  for (let left = days; left > 0;) { d++; if (new Date(Date.UTC(1899, 11, 30) + d * 86400000).getUTCDay() !== 0) left--; }
  return d;
}

/** Turns one cell into "COMPLETED", "yyyy-MM-dd", or "" (with the original text when it wasn't understood). */
function parseCell(v: unknown, XLSX: any): { value: string; note?: string } {
  if (v === null || v === undefined || v === "") return { value: "" };
  if (typeof v === "number") {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y > 2000) return { value: `${d.y}-${pad(d.m)}-${pad(d.d)}` };
    return { value: "", note: String(v) };
  }
  const s = String(v).trim();
  if (/^(completed|complete|done)$/i.test(s)) return { value: "COMPLETED" };
  if (s.toLowerCase().includes(NOT_UPDATED)) return { value: "" };
  let m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return { value: `${m[3]}-${pad(+m[2])}-${pad(+m[1])}` };
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return { value: `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` };
  return { value: "", note: s };
}

/** Builds the Schedule workbook: stage dates with formulas (previous date + working days, Sundays/holidays skipped) and a Settings sheet. */
export function buildScheduleWorkbook(XLSX: any, plots: PlotDef[], all: { villaNumber: number; phase: string; activity1Done?: boolean; plannedTargetDate?: string | null; plannedDateDefaulted?: boolean }[]) {
  const by = new Map(all.map((s) => [`${s.villaNumber}|${s.phase}`, s]));
    const enc = XLSX.utils.encode_cell;
    const ws: Record<string, any> = {};
    const set = (r: number, c: number, cell: any) => { ws[enc({ r, c })] = cell; };
    const FIRST = 2; // stage columns start at C (A = Villa No, B = Cluster)
    // Row 1: headings; row 2: working days per stage (editable)
    ["Villa No", "Cluster", ...CONSTRUCTION_PHASES.map((p) => p.label)].forEach((h, c) => set(0, c, { t: "s", v: h }));
    set(1, 0, { t: "s", v: "Days" });
    set(1, 1, { t: "s", v: "(working days)" });
    CONSTRUCTION_PHASES.forEach((ph, i) => {
      const d = STAGE_DAYS[ph.key];
      if (d !== undefined) set(1, FIRST + i, { t: "n", v: d });
    });
    const villas = [...plots].sort((a, b) => a.villa - b.villa);
    villas.forEach((p, vi) => {
      const r = vi + 2;
      set(r, 0, { t: "n", v: p.villa });
      set(r, 1, { t: "s", v: clusterOf(p.villa) });
      let prev: number | null | "done" = "done"; // serial date of the previous stage, null = no date
      CONSTRUCTION_PHASES.forEach((ph, i) => {
        const c = FIRST + i;
        const s = by.get(`${p.villa}|${ph.key}`);
        if (s?.activity1Done) { set(r, c, { t: "s", v: "Completed", z: TEXT_FMT }); prev = "done"; return; }
        if (prev === "done") {
          // first open stage after the completed ones: a typed date the site engineer changes
          if (s?.plannedTargetDate && !s.plannedDateDefaulted) { const v = toSerial(s.plannedTargetDate); set(r, c, { t: "s", v: serialToDmy(v), z: TEXT_FMT }); prev = v; }
          else { set(r, c, s?.plannedTargetDate ? { t: "s", v: NOT_UPDATED, z: TEXT_FMT } : { t: "z", z: TEXT_FMT }); prev = null; }
          return;
        }
        // later stages follow the previous column: previous date + this stage's working days, Sundays and holidays skipped
        const f = "NextDate"; // named formula: previous stage's date + this stage's working days (see Formulas → Name Manager)
        if (prev === null) { set(r, c, { t: "s", v: "", f, z: TEXT_FMT }); return; }
        const v = addWorkingDays(prev, STAGE_DAYS[ph.key] ?? 0);
        set(r, c, { t: "s", v: serialToDmy(v), f, z: TEXT_FMT });
        prev = v;
      });
    });
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: villas.length + 1, c: FIRST + CONSTRUCTION_PHASES.length - 1 } });
    ws["!cols"] = [{ wch: 9 }, { wch: 14 }, ...CONSTRUCTION_PHASES.map((p) => ({ wch: Math.max(12, p.label.length + 2) }))];

    // Settings sheet: weekly off days and a holiday list the formulas use
    const st: Record<string, any> = {};
    const put = (a: string, cell: any) => { st[a] = cell; };
    put("A1", { t: "s", v: "Schedule settings — the dates on the Schedule sheet are worked out from these" });
    put("A2", { t: "s", v: "Weekly off (7 digits Mon→Sun, 1 = off)" });
    put("B2", { t: "s", v: WEEKEND });
    put("A3", { t: "s", v: "0000001 = every Sunday off. 0000011 = Saturday and Sunday off." });
    put("A4", { t: "s", v: "Holidays: type DD-MM-YYYY in column A, one per row (festivals, site holidays)" });
    put("B4", { t: "s", v: "Read as" });
    for (let r = 5; r <= HOLIDAY_LAST_ROW; r++) {
      put(`A${r}`, { t: "z", z: TEXT_FMT });
      put(`B${r}`, { t: "n", v: 0, f: "HolidayDate", z: DATE_FMT });
    }
    put("C1", { t: "s", v: "How to use" });
    HOW_TO.forEach((line, i) => put(`C${i + 2}`, { t: "s", v: line }));
    st["!ref"] = `A1:C${HOLIDAY_LAST_ROW}`;
    st["!cols"] = [{ wch: 40 }, { wch: 12 }, { wch: 100 }];

    const wb = XLSX.utils.book_new();
    // Named formulas keep the cells short (=NextDate). Relative references in a name are stored as seen from A1:
    // XFD1 is "the cell to the left" and A$2 is "row 2 of this column".
    wb.Workbook = { Names: [
      { Name: "PrevDate", Ref: dateOf("Schedule!XFD1") },
      { Name: "StageDays", Ref: "N(Schedule!A$2)" },
      { Name: "WeeklyOff", Ref: WEEKEND_REF },
      { Name: "Holidays", Ref: HOLIDAYS_REF },
      { Name: "NextDate", Ref: 'IFERROR(TEXT(WORKDAY.INTL(PrevDate,StageDays,WeeklyOff,Holidays),"dd-mm-yyyy"),"")' },
      { Name: "HolidayDate", Ref: `IFERROR(${dateOf("Settings!XFD1")},0)` },
    ] };
    XLSX.utils.book_append_sheet(wb, ws, "Schedule");
    XLSX.utils.book_append_sheet(wb, st, "Settings");
  return wb;
}

/** Adds a hint to the stage cells (C3 onwards) of the Schedule sheet: clicking one shows "Type DD-MM-YYYY…". */
export function withDateCheck(XLSX: any, data: ArrayBuffer | Uint8Array, villaCount: number): Uint8Array {
  const zip = XLSX.CFB.read(new Uint8Array(data as ArrayBuffer), { type: "array" });
  const idx = zip.FullPaths.findIndex((n: string) => n.endsWith("/xl/worksheets/sheet1.xml"));
  const entry = idx >= 0 ? zip.FileIndex[idx] : null;
  if (!entry) return new Uint8Array(data as ArrayBuffer);
  const xml = new TextDecoder().decode(entry.content);
  const lastCol = XLSX.utils.encode_col(1 + CONSTRUCTION_PHASES.length);
  const dv = `<dataValidations count="1"><dataValidation allowBlank="1" showInputMessage="1" promptTitle="Date"`
    + ` prompt="Type DD-MM-YYYY, e.g. 08-11-2026 = 8 November. Or Completed."`
    + ` sqref="C3:${lastCol}${villaCount + 2}"/></dataValidations>`;
  const at = xml.search(/<(hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[ >\/]|<\/worksheet>/);
  if (at < 0) return new Uint8Array(data as ArrayBuffer);
  entry.content = new TextEncoder().encode(xml.slice(0, at) + dv + xml.slice(at));
  return new Uint8Array(XLSX.CFB.write(zip, { fileType: "zip", type: "array" }));
}

/** Export / Import of the villa-wise stage schedule (planned dates and completed stages) as Excel. */
export default function ScheduleImportExport({ projectName, plots, isAdmin, onImported }: {
  projectName: string; plots: PlotDef[]; isAdmin: boolean; onImported: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [imp, setImp] = useState<{
    fileName: string; cells: { villa: number; phase: string; value: string }[]; fileVillas: number; filled: number;
    notes: string[]; unknownVillas: number[]; preview: ScheduleImportResult | null; done: boolean; working: boolean;
  } | null>(null);
  const [fillMissing, setFillMissing] = useState(true);

  const handleExport = async () => {
    setBusy(true); setError("");
    try {
      const all = await villaConstructionService.getAllByProject(projectName);
      const XLSX = await loadSheetJS();
      const wb = buildScheduleWorkbook(XLSX, plots, all);
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const data = withDateCheck(XLSX, XLSX.write(wb, { bookType: "xlsx", type: "array" }), plots.length);
      downloadBytes(`Work Execution Schedule - ${projectName} - ${today}.xlsx`, data);
    } catch (e: any) {
      setError(e?.message || "Export failed");
    }
    setBusy(false);
  };

  const buildCells = async (file: File, fill: boolean) => {
    const XLSX = await loadSheetJS();
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const cells = new Map<string, string>();
    const notes: string[] = [];
    const fileVillaSet = new Set<number>();
    const known = new Set(plots.map((p) => p.villa));
    const unknown = new Set<number>();
    for (const name of wb.SheetNames) {
      const grid: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: "" });
      let cols: { idx: number; phase: string }[] = [];
      let villaCol = -1;
      for (const row of grid) {
        const vIdx = row.findIndex((c) => /^villa/.test(norm(c)));
        const mapped = row.map((c, idx) => ({ idx, phase: phaseForHeader(c) || "" })).filter((x) => x.phase);
        if (vIdx >= 0 && mapped.length >= 3) { villaCol = vIdx; cols = mapped; continue; } // header row (repeats are fine)
        if (villaCol < 0) continue;
        const villa = Number(String(row[villaCol]).trim());
        if (!Number.isInteger(villa) || villa <= 0) continue;
        if (!known.has(villa)) { unknown.add(villa); continue; }
        fileVillaSet.add(villa);
        for (const c of cols) {
          const { value, note } = parseCell(row[c.idx], XLSX);
          if (note) notes.push(`Villa ${villa} · ${CONSTRUCTION_PHASES.find((p) => p.key === c.phase)?.label}: "${note}" — treated as no date`);
          cells.set(`${villa}|${c.phase}`, value);
        }
      }
    }
    let filled = 0;
    if (fill) {
      for (const p of plots) for (const ph of CONSTRUCTION_PHASES) {
        const k = `${p.villa}|${ph.key}`;
        if (!cells.has(k)) { cells.set(k, ""); filled++; }
      }
    }
    return {
      cells: Array.from(cells, ([k, value]) => { const [v, phase] = k.split("|"); return { villa: Number(v), phase, value }; }),
      fileVillas: fileVillaSet.size, filled, notes, unknownVillas: Array.from(unknown).sort((a, b) => a - b),
    };
  };

  const startImport = async (file: File, fill = fillMissing) => {
    setError("");
    try {
      const b = await buildCells(file, fill);
      if (!b.fileVillas) { setError("No villa rows found. The sheet needs a 'Villa' column and stage columns such as Earthwork, PCC, Footings…"); return; }
      setImp({ fileName: file.name, ...b, preview: null, done: false, working: true });
      const preview = await villaConstructionService.importSchedule(projectName, b.cells, true);
      setImp({ fileName: file.name, ...b, preview, done: false, working: false });
      (window as any).__scheduleFile = file;
    } catch (e: any) {
      setImp(null);
      setError(e?.response?.data?.error || e?.message || "Could not read the file");
    }
  };

  const confirm = async () => {
    if (!imp) return;
    setImp({ ...imp, working: true });
    try {
      const res = await villaConstructionService.importSchedule(projectName, imp.cells, false);
      setImp({ ...imp, preview: res, done: true, working: false });
      onImported();
    } catch (e: any) {
      setImp({ ...imp, working: false });
      setError(e?.response?.data?.error || "Import failed");
    }
  };

  const p = imp?.preview;
  return (
    <>
      <div className="flex items-center gap-2">
        <button onClick={() => void handleExport()} disabled={busy} title="Download every villa's stages as Excel"
          className="px-3 py-1.5 text-xs rounded-lg border border-gray-300 bg-white hover:bg-gray-50 whitespace-nowrap disabled:opacity-50">
          {busy ? "Exporting…" : "⬇ Export schedule"}
        </button>
        {isAdmin && (
          <label title="Import planned dates / completed stages from Excel" className="px-3 py-1.5 text-xs rounded-lg border border-gray-300 bg-white hover:bg-gray-50 whitespace-nowrap cursor-pointer">
            ⬆ Import schedule
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void startImport(f); }} />
          </label>
        )}
      </div>
      {error && <div className="w-full text-xs bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 flex justify-between gap-2"><span>{error}</span><button onClick={() => setError("")}>&times;</button></div>}

      {imp && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b flex justify-between items-center">
              <h2 className="text-lg font-bold text-gray-800">{imp.done ? "Schedule imported" : "Import schedule — preview"}</h2>
              <button onClick={() => setImp(null)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-sm">
              <p className="text-gray-600">File <b>{imp.fileName}</b> · {imp.fileVillas} villas found · project <b>{projectName}</b></p>
              {!imp.done && (
                <label className="flex items-start gap-2 text-gray-700">
                  <input type="checkbox" className="mt-0.5" checked={fillMissing} disabled={imp.working}
                    onChange={(e) => { setFillMissing(e.target.checked); const f = (window as any).__scheduleFile; if (f) void startImport(f, e.target.checked); }} />
                  <span>Villas and stages missing from the file get today's date, shown in <span className="px-1 rounded bg-amber-300">amber</span> as "not updated" ({imp.filled} stage{imp.filled === 1 ? "" : "s"})</span>
                </label>
              )}
              {!p ? <p className="text-gray-400">Checking…</p> : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  {[["Skipped (completed)", p.skippedCompleted + p.skippedDone, "bg-green-50 text-green-800"], ["Planned dates set", p.datesSet, "bg-blue-50 text-blue-800"],
                    ["Not updated (today)", p.defaulted, "bg-amber-50 text-amber-800"], ["Unchanged", p.unchanged, "bg-gray-50 text-gray-600"]].map(([l, v, c]) => (
                    <div key={l as string} className={`rounded-lg p-2 ${c}`}><div className="text-xl font-bold">{v as number}</div><div className="text-[11px]">{l as string}{imp.done ? "" : " (will be)"}</div></div>
                  ))}
                </div>
              )}
              <p className="text-xs text-gray-500">Only stages that are not completed are updated: a date becomes the planned target date. Cells marked "Completed" in the sheet, and stages already done here, are skipped. Tick stages as done in Work Execution Updates.</p>
              {imp.unknownVillas.length > 0 && <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded p-2">Skipped villa numbers not in this project: {imp.unknownVillas.join(", ")}</div>}
              {imp.notes.length > 0 && (
                <details className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded p-2" open={imp.notes.length <= 8}>
                  <summary className="cursor-pointer font-medium">{imp.notes.length} cell{imp.notes.length === 1 ? "" : "s"} with text instead of a date</summary>
                  <ul className="mt-1 list-disc pl-4 space-y-0.5">{imp.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                </details>
              )}
              {p && p.warnings.length > 0 && (
                <details className="text-xs bg-gray-50 border border-gray-200 text-gray-700 rounded p-2">
                  <summary className="cursor-pointer font-medium">{p.warnings.length} stage{p.warnings.length === 1 ? "" : "s"} already done here but dated in the file</summary>
                  <ul className="mt-1 list-disc pl-4 space-y-0.5">{p.warnings.map((n, i) => <li key={i}>{n}</li>)}</ul>
                </details>
              )}
            </div>
            <div className="px-5 py-4 border-t flex justify-end gap-2">
              <button onClick={() => setImp(null)} className="px-4 py-2 text-sm border rounded-lg hover:bg-gray-50">{imp.done ? "Close" : "Cancel"}</button>
              {!imp.done && (
                <button onClick={() => void confirm()} disabled={imp.working || !p || p.datesSet + p.defaulted === 0}
                  className="px-4 py-2 text-sm bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50">
                  {imp.working ? "Working…" : "Import"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
