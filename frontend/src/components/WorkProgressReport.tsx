/**
 * Work Execution › Summary › 📊 Progress & Forecast report (preview, Excel, print).
 * For each stage tab: week-wise and month-wise planned vs achieved up to today, how far the work is behind (or ahead of)
 * the plan, and the estimated completion against the plan's target date.
 *
 * Planned = the stage's Planned Target Date. Achieved = the day the stage was completed (Actual Completion Date, or the day
 * it was ticked Done). Stages ticked by a schedule import have no completion day: they count as "done before tracking".
 */
import { useEffect, useMemo, useState } from "react";
import type { VillaConstructionStatusDto } from "../services/villaConstructionService";
import { CONSTRUCTION_PHASES } from "../pages/MasterPlanPage";
import { downloadXlsxBook } from "../utils/sheetjs";
import { formatDate } from "../utils/date";

const IST = "Asia/Kolkata";
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: IST });
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const weekStart = (ymd: string) => addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7)); // Monday
const monthKey = (ymd: string) => ymd.slice(0, 7);
const monthEnd = (key: string) => { const [y, m] = key.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const monthLabel = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", month: "short", year: "numeric" });
const nextMonth = (key: string) => { const [y, m] = key.split("-").map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); };
const fd = (ymd?: string | null) => (ymd ? formatDate(ymd) : "—");

/** The day a done stage was completed; null when unknown (ticked by a schedule import) */
function doneDay(s?: VillaConstructionStatusDto): string | null {
  if (!s?.activity1Done) return null;
  if (s.actualCompletionDate) return s.actualCompletionDate.slice(0, 10);
  if (s.completionImported) return null;
  return s.completedAt ? s.completedAt.slice(0, 10) : null;
}

export interface Bucket { from: string; to: string; label: string; planned: number; achieved: number; ahead: number; cumPlanned: number; cumAchieved: number; gap: number }
export interface StageReport {
  key: string; label: string; total: number; done: number; remaining: number;
  doneUndated: number; doneNoPlan: number; noPlanPending: number; overdue: number; ahead: number;
  planStart: string | null; target: string | null; plannedByToday: number;
  /** villas overdue less villas done ahead of plan (+ behind / − ahead) */
  behind: number;
  /** average days late of the overdue villas */
  delayDays: number;
  /** planned date left as the import day ("not updated"): not used for dates */
  notUpdated: number;
  /** completions with a date in the last 4 weeks, per week */
  recentPerWeek: number; plannedPerWeek: number; requiredPerWeek: number | null;
  estimate: string | null; estimateBasis: string; slipDays: number | null;
  weeks: Bucket[]; months: Bucket[];
}

function buckets(ranges: { from: string; to: string; label: string }[], plans: string[], dones: { day: string; plan: string | null }[], basePlanned: number, baseAchieved: number, today: string): Bucket[] {
  let cp = basePlanned, ca = baseAchieved;
  return ranges.map((r) => {
    // the current week / month counts what was planned up to today only
    const upTo = r.to > today ? today : r.to;
    const planned = plans.filter((p) => p >= r.from && p <= upTo).length;
    const inR = dones.filter((d) => d.day >= r.from && d.day <= r.to);
    const ahead = inR.filter((d) => d.plan != null && d.plan > r.to).length;
    cp += planned; ca += inR.length;
    return { ...r, planned, achieved: inR.length, ahead, cumPlanned: cp, cumAchieved: ca, gap: cp - ca };
  });
}

const realPlan = (s?: VillaConstructionStatusDto) => (s?.plannedTargetDate && !s.plannedDateDefaulted ? s.plannedTargetDate.slice(0, 10) : null);

export function analyse(statuses: VillaConstructionStatusDto[], villas: number[], today = todayIST()): StageReport[] {
  const map = new Map<string, VillaConstructionStatusDto>();
  statuses.forEach((s) => map.set(`${s.villaNumber}-${s.phase}`, s));
  const at = (v: number, k: string) => map.get(`${v}-${k}`);

  // Each villa's delay today: how late its next pending stage already is. A villa whose last dated stage finished
  // before its plan is ahead by that much. The delay carries to all its later stages.
  const slip = new Map<number, number>();
  for (const v of villas) {
    let d = 0;
    const next = CONSTRUCTION_PHASES.find((ph) => !at(v, ph.key)?.activity1Done && realPlan(at(v, ph.key)));
    const np = next ? realPlan(at(v, next.key)) : null;
    if (np && np < today) d = daysBetween(np, today);
    else {
      const lastDone = [...CONSTRUCTION_PHASES].reverse().find((ph) => doneDay(at(v, ph.key)) && realPlan(at(v, ph.key)));
      if (lastDone) d = Math.min(0, daysBetween(realPlan(at(v, lastDone.key))!, doneDay(at(v, lastDone.key))!));
    }
    slip.set(v, d);
  }

  return CONSTRUCTION_PHASES.map((ph) => {
    const rows = villas.map((v) => at(v, ph.key));
    const total = rows.length;
    const doneRows = rows.filter((s) => s?.activity1Done);
    const plans = rows.map((s) => s?.plannedTargetDate?.slice(0, 10)).filter((p): p is string => !!p).sort();
    const realPlans = rows.map(realPlan).filter((p): p is string => !!p).sort();
    const dones = doneRows.map((s) => ({ day: doneDay(s), plan: s?.plannedTargetDate?.slice(0, 10) ?? null }));
    const dated = dones.filter((d): d is { day: string; plan: string | null } => d.day != null);
    const doneUndated = dones.length - dated.length;
    const doneNoPlan = doneRows.filter((s) => !s?.plannedTargetDate).length;
    const noPlanPending = rows.filter((s) => !s?.activity1Done && !s?.plannedTargetDate).length;
    const notUpdated = rows.filter((s) => !s?.activity1Done && s?.plannedDateDefaulted).length;
    const late = rows.filter((s) => !s?.activity1Done && s?.plannedTargetDate && s.plannedTargetDate.slice(0, 10) < today);
    const overdue = late.length;
    const ahead = dated.filter((d) => d.plan != null && d.day < d.plan).length;
    const done = doneRows.length, remaining = total - done;
    const planStart = plans[0] ?? null, target = realPlans.length ? realPlans[realPlans.length - 1] : plans.length ? plans[plans.length - 1] : null;
    const plannedByToday = doneNoPlan + plans.filter((p) => p <= today).length;
    // done ahead: completed while their planned date is still to come; they make up for overdue ones
    const aheadFuture = doneRows.filter((s) => s?.plannedTargetDate && s.plannedTargetDate.slice(0, 10) > today).length;
    const behind = overdue - aheadFuture;
    const lateDays = late.map(realPlan).filter((p): p is string => !!p).map((p) => daysBetween(p, today));
    const delayDays = lateDays.length ? Math.round(lateDays.reduce((a, x) => a + x, 0) / lateDays.length) : 0;
    const recent = dated.filter((d) => d.day > addDays(today, -28) && d.day <= today).length;
    const recentPerWeek = Math.round((recent / 4) * 10) / 10;
    const futurePlans = plans.filter((p) => p > today);
    const weeksToTarget = target && target > today ? daysBetween(today, target) / 7 : 0;
    const plannedPerWeek = weeksToTarget > 0 ? Math.round((futurePlans.length / weeksToTarget) * 10) / 10 : 0;
    const requiredPerWeek = remaining === 0 ? 0 : weeksToTarget > 0 ? Math.round((remaining / weeksToTarget) * 10) / 10 : null;
    // estimate: the last villa to finish this stage, each villa's plan moved by its delay (never before today)
    let estimate: string | null = null, estimateBasis = "";
    if (remaining === 0) { estimate = dated.length ? dated.map((d) => d.day).sort().pop()! : today; estimateBasis = "Completed"; }
    else {
      const f = villas.map((v) => ({ v, s: at(v, ph.key) })).filter((x) => !x.s?.activity1Done && realPlan(x.s))
        .map((x) => { const d = addDays(realPlan(x.s)!, slip.get(x.v) ?? 0); return d < today ? today : d; }).sort();
      estimate = f.length ? f[f.length - 1] : null;
      estimateBasis = f.length ? "Each villa's delay carried to its later stages" : "No planned dates";
      // capacity: the shortfall in villas at the stage's planned pace (all its villas over its plan window)
      const span = realPlans.length > 1 ? Math.max(1, daysBetween(realPlans[0], realPlans[realPlans.length - 1])) : 0;
      const catchUp = behind > 0 && span ? Math.round(behind / (total / span)) : 0;
      if (target && catchUp > 0) {
        const byPace = addDays(target < today ? today : target, catchUp);
        if (!estimate || byPace > estimate) { estimate = byPace; estimateBasis = `${behind} villas behind ≈ ${catchUp} days of planned work at the plan's pace`; }
      }
    }
    const slipDays = estimate && target ? daysBetween(target, estimate) : null;

    const lo = [planStart, ...dated.map((d) => d.day)].filter((x): x is string => !!x).sort()[0] ?? today;
    const first = lo > today ? today : lo;
    const wr: { from: string; to: string; label: string }[] = [];
    for (let w = weekStart(first); w <= today; w = addDays(w, 7)) wr.push({ from: w, to: addDays(w, 6), label: `${formatDate(w).slice(0, 5)} – ${formatDate(addDays(w, 6))}${addDays(w, 6) > today ? " (to date)" : ""}` });
    const mr: { from: string; to: string; label: string }[] = [];
    for (let m = monthKey(first); m <= monthKey(today); m = nextMonth(m)) mr.push({ from: `${m}-01`, to: monthEnd(m), label: monthLabel(m) + (monthEnd(m) > today ? " (to date)" : "") });
    // stages planned before the first period, or done with no day, are counted at the start
    const basePlanned = doneNoPlan, baseAchieved = doneUndated;
    return {
      key: ph.key, label: ph.label, total, done, remaining, doneUndated, doneNoPlan, noPlanPending, overdue, ahead,
      planStart, target, plannedByToday, behind, delayDays, notUpdated, recentPerWeek, plannedPerWeek, requiredPerWeek, estimate, estimateBasis, slipDays,
      weeks: buckets(wr, plans, dated, basePlanned, baseAchieved, today), months: buckets(mr, plans, dated, basePlanned, baseAchieved, today),
    };
  });
}

/** A stage can't finish with less delay than the stage before it, unless the pace goes up */
export function carryDelay(rep: StageReport[]): StageReport[] {
  let carried = 0, from = "";
  return rep.map((r) => {
    if (!r.remaining || !r.target || !r.estimate || r.slipDays == null) return r;
    if (r.slipDays >= carried) { carried = r.slipDays; from = r.label; return r; }
    return { ...r, estimate: addDays(r.target, carried), slipDays: carried, estimateBasis: `Carries the ${carried}-day delay of ${from}` };
  });
}

const delayText = (r: StageReport) => (r.behind > 0 ? `${r.behind} villas behind · avg ${r.delayDays} days late` : r.behind < 0 ? `${-r.behind} villas ahead` : r.remaining ? "On plan" : "Done");
const delayCls = (r: StageReport) => (r.behind > 0 ? "text-red-700" : r.behind < 0 ? "text-green-700" : "text-gray-700");

function BucketTable({ title, rows }: { title: string; rows: Bucket[] }) {
  return (
    <div className="bg-white rounded-lg border overflow-hidden">
      <div className="px-3 py-2 bg-gray-50 border-b text-sm font-semibold">{title}</div>
      <div className="max-h-[420px] overflow-auto">
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-600 sticky top-0"><tr>
            <th className="text-left px-2 py-1.5">Period</th><th className="text-right px-1.5">Planned</th><th className="text-right px-1.5">Achieved</th>
            <th className="text-right px-1.5" title="Achieved in this period but planned for a later date">Ahead</th><th className="text-right px-1.5" title="Cumulative planned">Cum. plan</th><th className="text-right px-1.5" title="Cumulative achieved">Cum. done</th><th className="text-right px-1.5">Gap</th></tr></thead>
          <tbody className="divide-y">
            {rows.map((b) => (
              <tr key={b.from} className={b.achieved < b.planned ? "bg-red-50/40" : b.achieved > b.planned ? "bg-green-50/50" : ""}>
                <td className="px-2 py-1 whitespace-nowrap">{b.label}</td>
                <td className="px-1.5 text-right">{b.planned}</td>
                <td className="px-1.5 text-right font-semibold">{b.achieved}</td>
                <td className="px-1.5 text-right text-green-700">{b.ahead || ""}</td>
                <td className="px-1.5 text-right">{b.cumPlanned}</td>
                <td className="px-1.5 text-right">{b.cumAchieved}</td>
                <td className={`px-1.5 text-right whitespace-nowrap font-semibold ${b.gap > 0 ? "text-red-700" : b.gap < 0 ? "text-green-700" : ""}`}>{b.gap > 0 ? `${b.gap} behind` : b.gap < 0 ? `${-b.gap} ahead` : "0"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReportPreview({ projectName, statuses, villas, onClose }: { projectName: string; statuses: VillaConstructionStatusDto[]; villas: number[]; onClose: () => void }) {
  const today = todayIST();
  const rep = useMemo(() => carryDelay(analyse(statuses, villas, today)), [statuses, villas, today]);
  const [sel, setSel] = useState(() => (rep.find((r) => r.remaining > 0 && r.done > 0) ?? rep[0]).key);
  const cur = rep.find((r) => r.key === sel)!;
  const last = [...rep].reverse().find((r) => r.target);
  const undated = rep.reduce((a, r) => a + r.doneUndated, 0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const exportExcel = () => {
    const head = ["Tab", "Period from", "Period to", "Planned", "Achieved", "Of it ahead of plan", "Cumulative planned", "Cumulative achieved", "Gap (+ behind / − ahead)"];
    const bucketRows = (k: "weeks" | "months") => rep.flatMap((r) => r[k].map((b) => [r.label, fd(b.from), fd(b.to), b.planned, b.achieved, b.ahead, b.cumPlanned, b.cumAchieved, b.gap] as (string | number | null)[]));
    return downloadXlsxBook(`Work Progress & Forecast ${projectName} ${formatDate(today).replace(/\//g, "-")}.xlsx`, [
      { name: "Forecast", rows: [
        [`Work Execution: Progress & Forecast · ${projectName} · as on ${fd(today)}`], [],
        ["Tab", "Villas", "Done", "Remaining", "Planned by today", "Overdue", "Done ahead of plan", "Done before tracking (no date)", "Plan start", "Target date (initial plan)", "Villas behind today (overdue − done ahead)", "Avg days late (overdue villas)", "Pace last 4 weeks (/week)", "Planned pace (/week)", "Pace needed for target (/week)", "Estimated completion", "Delay at completion (days)", "Basis"],
        ...rep.map((r) => [r.label, r.total, r.done, r.remaining, r.plannedByToday, r.overdue, r.ahead, r.doneUndated, fd(r.planStart), fd(r.target), r.behind, r.delayDays, r.recentPerWeek, r.plannedPerWeek, r.requiredPerWeek, fd(r.estimate), r.slipDays, r.estimateBasis]),
      ] },
      { name: "Week-wise", rows: [head, ...bucketRows("weeks")] },
      { name: "Month-wise", rows: [head, ...bucketRows("months")] },
    ]);
  };

  const print = () => {
    const esc = (t: unknown) => String(t ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
    const w = window.open("", "_blank");
    if (!w) return;
    const tbl = (title: string, bs: Bucket[]) => `<h4>${esc(title)}</h4><table><tr><th>Period</th><th>Planned</th><th>Achieved</th><th>Ahead</th><th>Cum. planned</th><th>Cum. achieved</th><th>Gap</th></tr>${bs.map((b) => `<tr><td>${esc(b.label)}</td><td>${b.planned}</td><td>${b.achieved}</td><td>${b.ahead || ""}</td><td>${b.cumPlanned}</td><td>${b.cumAchieved}</td><td>${b.gap > 0 ? b.gap + " behind" : b.gap < 0 ? -b.gap + " ahead" : 0}</td></tr>`).join("")}</table>`;
    w.document.write(`<!doctype html><title>Progress & Forecast ${esc(projectName)}</title><style>body{font-family:Arial,sans-serif;padding:20px;color:#111;font-size:12px}table{border-collapse:collapse;width:100%;margin-bottom:10px}td,th{border:1px solid #bbb;padding:3px 6px;text-align:right}td:first-child,th:first-child{text-align:left}th{background:#f3f4f6}h3{margin:18px 0 4px;page-break-before:always}h3.first{page-break-before:auto}</style>
      <h2>Work Execution · Progress &amp; Forecast · ${esc(projectName)}</h2><p>As on ${fd(today)}. Planned = Planned Target Date; Achieved = day completed. ${undated ? `${undated} stage completions came from the schedule import with no day: counted as done before tracking.` : ""}</p>
      <table><tr><th>Tab</th><th>Done / Villas</th><th>Overdue</th><th>Ahead</th><th>Target (initial plan)</th><th>Behind today</th><th>Estimated completion</th><th>Delay at completion</th><th>Basis</th></tr>
      ${rep.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.done} / ${r.total}</td><td>${r.overdue}</td><td>${r.ahead}</td><td>${fd(r.target)}</td><td>${esc(delayText(r))}</td><td>${fd(r.estimate)}</td><td>${r.slipDays == null ? "—" : r.slipDays > 0 ? r.slipDays + " days late" : r.slipDays < 0 ? -r.slipDays + " days early" : "on target"}</td><td>${esc(r.estimateBasis)}</td></tr>`).join("")}</table>
      ${rep.filter((r) => r.total).map((r, i) => `<h3 class="${i === 0 ? "first" : ""}">${esc(r.label)} · ${r.done}/${r.total} done · ${esc(delayText(r))}</h3>${tbl("Week-wise", r.weeks)}${tbl("Month-wise", r.months)}`).join("")}<script>window.print()<\/script>`);
    w.document.close();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/50 flex items-start justify-center p-2 sm:p-6 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-7xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 sm:px-6 py-3 border-b bg-indigo-50 rounded-t-xl flex flex-wrap items-center gap-2">
          <h2 className="font-bold text-gray-800 text-base sm:text-lg mr-auto">📊 Progress &amp; Forecast · {projectName} · as on {fd(today)}</h2>
          <button onClick={() => void exportExcel()} className="px-3 py-1.5 text-sm rounded-lg border border-green-600 text-green-700 bg-white hover:bg-green-50">⬇ Excel</button>
          <button onClick={print} className="px-3 py-1.5 text-sm rounded-lg border border-gray-400 text-gray-700 bg-white hover:bg-gray-50">🖨 Print / PDF</button>
          <button onClick={onClose} className="px-3 py-1.5 text-sm rounded-lg bg-gray-800 text-white">✕ Close</button>
        </div>
        <div className="p-3 sm:p-5 space-y-4">
          {last && (
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="rounded-lg border p-3 bg-white"><div className="text-xs text-gray-500">Structure target (initial plan, {last.label})</div><div className="text-xl font-bold">{fd(last.target)}</div></div>
              <div className="rounded-lg border p-3 bg-white"><div className="text-xs text-gray-500">Estimated completion at current progress</div><div className="text-xl font-bold text-indigo-800">{fd(last.estimate)}</div><div className="text-[11px] text-gray-500">{last.estimateBasis}</div></div>
              <div className={`rounded-lg border p-3 ${last.slipDays && last.slipDays > 0 ? "bg-red-50 border-red-200" : "bg-green-50 border-green-200"}`}><div className="text-xs text-gray-500">Delay at completion</div>
                <div className={`text-xl font-bold ${last.slipDays && last.slipDays > 0 ? "text-red-700" : "text-green-700"}`}>{last.slipDays == null ? "—" : last.slipDays > 0 ? `${last.slipDays} days late` : last.slipDays < 0 ? `${-last.slipDays} days early` : "On target"}</div></div>
            </div>
          )}
          <div className="bg-white rounded-lg border overflow-x-auto">
            <table className="w-full text-xs min-w-[1000px]">
              <thead className="bg-gray-50 text-gray-600"><tr>
                <th className="text-left px-2 py-2">Tab</th><th className="text-right px-2">Done / Villas</th><th className="text-right px-2">Planned by today</th><th className="text-right px-2">Overdue</th>
                <th className="text-right px-2" title="Completed before their planned date">Ahead</th><th className="text-right px-2">Target (initial plan)</th><th className="text-right px-2" title="Overdue villas less villas done ahead of their planned date; average days late of the overdue ones">Behind today</th>
                <th className="text-right px-2" title="Villas per week: last 4 weeks / planned / needed to meet the target">Pace /week<br />actual · plan · needed</th>
                <th className="text-right px-2">Estimated completion</th><th className="text-right px-2">Delay at completion</th></tr></thead>
              <tbody className="divide-y">
                {rep.map((r) => (
                  <tr key={r.key} onClick={() => setSel(r.key)} className={`cursor-pointer hover:bg-indigo-50 ${sel === r.key ? "bg-indigo-50 font-semibold" : ""}`}>
                    <td className="px-2 py-1.5">{r.label}</td>
                    <td className="px-2 text-right">{r.done} / {r.total}</td>
                    <td className="px-2 text-right">{r.plannedByToday}</td>
                    <td className={`px-2 text-right ${r.overdue ? "text-red-700 font-semibold" : ""}`}>{r.overdue}</td>
                    <td className="px-2 text-right text-green-700">{r.ahead || ""}</td>
                    <td className="px-2 text-right">{fd(r.target)}</td>
                    <td className={`px-2 text-right ${delayCls(r)}`}>{delayText(r)}</td>
                    <td className="px-2 text-right whitespace-nowrap">{r.recentPerWeek} · {r.plannedPerWeek} · <b className={r.requiredPerWeek != null && r.requiredPerWeek > r.plannedPerWeek ? "text-red-700" : ""}>{r.requiredPerWeek ?? "—"}</b></td>
                    <td className="px-2 text-right" title={r.estimateBasis}>{fd(r.estimate)}</td>
                    <td className={`px-2 text-right ${r.slipDays && r.slipDays > 0 ? "text-red-700" : "text-green-700"}`}>{r.slipDays == null ? "—" : r.slipDays > 0 ? `${r.slipDays} days late` : r.slipDays < 0 ? `${-r.slipDays} days early` : "on target"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-1">
            {rep.map((r) => (
              <button key={r.key} onClick={() => setSel(r.key)} className={`px-2.5 py-1 rounded-md text-xs border ${sel === r.key ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-700 hover:bg-gray-100"}`}>{r.label}</button>
            ))}
          </div>
          <div className="rounded-lg border bg-indigo-50/50 p-3 text-sm flex flex-wrap gap-x-6 gap-y-1">
            <b>{cur.label}</b>
            <span>{cur.done} of {cur.total} done · {cur.remaining} remaining</span>
            <span className={delayCls(cur)}>{delayText(cur)}{cur.overdue ? ` · ${cur.overdue} overdue` : ""}</span>
            {cur.ahead > 0 && <span className="text-green-700">{cur.ahead} done ahead of plan</span>}
            <span>Target {fd(cur.target)} → estimated <b>{fd(cur.estimate)}</b> <span className="text-gray-500">({cur.estimateBasis})</span></span>
            {cur.requiredPerWeek != null && cur.remaining > 0 && <span>To recover: <b>{cur.requiredPerWeek}</b> villas/week until {fd(cur.target)} (plan has {cur.plannedPerWeek}/week)</span>}
            {(cur.doneUndated > 0 || cur.noPlanPending > 0 || cur.notUpdated > 0) && <span className="text-xs text-gray-500 w-full">{cur.doneUndated > 0 ? `${cur.doneUndated} done before tracking (schedule import, no day) are counted in the first row's totals. ` : ""}{cur.noPlanPending > 0 ? `${cur.noPlanPending} pending villas have no planned date. ` : ""}{cur.notUpdated > 0 ? `${cur.notUpdated} planned dates not updated (import day).` : ""}</span>}
          </div>
          <div className="grid xl:grid-cols-2 gap-3">
            <BucketTable title={`Week-wise · ${cur.label} (Mon – Sun, up to this week)`} rows={cur.weeks} />
            <BucketTable title={`Month-wise · ${cur.label} (up to this month)`} rows={cur.months} />
          </div>
          <p className="text-xs text-gray-500">
            Planned = villas whose Planned Target Date falls in the period (this week / month: up to today). Achieved = villas completed in the period (Actual Completion Date, or the day ticked Done); “of it ahead” were planned for a later date.
            Cumulative totals start with stages already done before tracking. Behind today = overdue villas less villas done ahead of their planned date, with the average days late of the overdue ones.
            Estimated completion: each villa's delay today (how late its next pending stage is; earlier when it finished early) moves its later stages, and the villas behind need extra time at the plan's pace (all the stage's villas over its planned window); a stage can't finish with less delay than the stage before it unless the pace goes up. Planned dates left as the import day (“not updated”) are not used for dates.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Button for the Summary tab: opens the preview (with Excel and Print) */
export default function WorkProgressReportButton({ projectName, statuses, villas }: { projectName: string; statuses: VillaConstructionStatusDto[]; villas: number[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} disabled={!villas.length}
        className="px-3 py-1.5 text-sm font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">📊 Progress &amp; Forecast report</button>
      {open && <ReportPreview projectName={projectName} statuses={statuses} villas={villas} onClose={() => setOpen(false)} />}
    </>
  );
}
