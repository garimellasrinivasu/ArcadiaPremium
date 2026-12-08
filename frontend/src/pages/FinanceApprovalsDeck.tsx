import { useEffect, useState } from "react";
import { formatDate } from "../utils/date";
import type { Member, Req } from "./FinanceApprovalsPage";

/*
 * Presentation of the Finance Payments Vs Approvals data. buildDeck() turns the requests into a list of slides once;
 * DeckViewer shows them on screen and downloadDeck() writes the same slides as a PowerPoint file.
 */

/* ---------------------------------------------------------------- slide model */

type Tone = "blue" | "green" | "amber" | "red" | "gray" | "indigo";
interface Kpi { label: string; value: string; sub?: string; tone?: Tone }
interface Bar { label: string; value: number; display: string; tone?: Tone }
type Block =
  | { kind: "kpis"; items: Kpi[] }
  | { kind: "flow"; steps: { title: string; text: string }[] }
  | { kind: "bullets"; title?: string; items: string[] }
  | { kind: "bars"; title: string; items: Bar[]; empty?: string }
  | { kind: "columns"; title: string; cats: string[]; series: { name: string; tone: Tone; values: number[] }[] }
  | { kind: "table"; title?: string; head: string[]; rows: string[][]; right?: number[]; empty?: string };
export interface Slide { title: string; subtitle?: string; blocks: Block[]; cover?: boolean }
export interface Deck { title: string; periodLabel: string; slides: Slide[] }

const HEX: Record<Tone, string> = { blue: "2563EB", green: "16A34A", amber: "D97706", red: "DC2626", gray: "6B7280", indigo: "4F46E5" };
const NAVY = "1F3A5F";

/* ---------------------------------------------------------------- helpers */

const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : "");
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
const mondayOf = (iso: string) => { const d = new Date(iso + "T00:00:00Z"); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };
const inr = (v: number) => "₹ " + Math.round(v).toLocaleString("en-IN");
const lakh = (v: number) => (v >= 1e7 ? `₹ ${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹ ${(v / 1e5).toFixed(2)} L` : inr(v));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const hrs = (h: number) => (h < 24 ? `${Math.max(1, Math.round(h))} h` : `${(h / 24).toFixed(1)} days`);
const sum = (rs: Req[]) => rs.reduce((s, r) => s + r.amount, 0);
const isOpen = (r: Req) => r.status === "PENDING" || r.status === "QUERY";
const STATUS: Record<string, string> = { PENDING: "Pending", QUERY: "Query", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled", WITHDRAWN: "Withdrawn" };
const isCancelled = (r: Req) => r.status === "CANCELLED" || r.status === "WITHDRAWN";

/* ---------------------------------------------------------------- building the slides */

export function buildDeck(all: Req[], partners: Member[], from: string, to: string, periodLabel: string): Deck {
  const today = todayIso();
  const inP = (d: string) => (!from || d >= from) && (!to || d <= to);
  const raised = all.filter((r) => inP(day(r.raisedAt)));
  const live = raised.filter((r) => !isCancelled(r));
  const approved = live.filter((r) => r.status === "APPROVED");
  const open = live.filter(isOpen);
  const rejected = live.filter((r) => r.status === "REJECTED");
  const pays = live.flatMap((r) => r.payments.map((p) => ({ p, r })));
  const paid = pays.reduce((s, { p }) => s + p.amount, 0);
  const unpaidApproved = approved.filter((r) => r.balance > 0.004);
  const N = Math.max(partners.length, ...live.map((r) => r.approvals.length), 1);
  const names = partners.map((p) => p.displayName).join(", ");
  const slides: Slide[] = [];

  // 1. Cover
  slides.push({
    cover: true, title: "Finance Payments Vs Approvals",
    subtitle: `${periodLabel}  ·  prepared ${formatDate(today)}`,
    blocks: [{ kind: "bullets", items: [
      `${plural(live.length, "request")} worth ${lakh(sum(live))} raised in this period`,
      `${plural(approved.length, "request")} fully approved, ${open.length} waiting, ${rejected.length} rejected`,
      `${lakh(paid)} paid out so far against these requests`,
      ...(names ? [`Approvers: ${names}`] : []),
    ] }],
  });

  // 2. How it works
  slides.push({
    title: "How a payment gets approved",
    subtitle: "Every financial transaction goes through the same steps on the Finance Payments Vs Approvals page",
    blocks: [
      { kind: "flow", steps: [
        { title: "1. Raise", text: "Anyone raises a request: project, type, paid to, amount, purpose, bill attached" },
        { title: "2. Notify", text: `All ${N} partners get it at the same time by email and WhatsApp` },
        { title: "3. Approve", text: "Each partner approves, rejects or asks a question from their own login, in any order" },
        { title: "4. Pay", text: "Accounts records the payment (part payments allowed) with mode and UTR / reference" },
        { title: "5. Review", text: "Approved Log, weekly / monthly reports, Excel and this presentation" },
      ] },
      { kind: "bullets", title: "Rules", items: [
        `Approved only when all ${N} partners approve; there's no amount limit for fewer approvals`,
        "If any partner rejects, the request is closed and accounts must not pay it",
        "A question (query) goes back to the person who raised it; they reply in the comments",
        "Money can be paid while approvals are in progress, never before the request is raised",
        "Every payment remembers how many approvals it had on the day it was paid",
        "Partners get a reminder at 9 AM every day, Sundays included, listing what still waits for them",
      ] },
    ],
  });

  // 3. At a glance
  slides.push({
    title: "At a glance", subtitle: periodLabel,
    blocks: [{ kind: "kpis", items: [
      { label: "Requests raised", value: String(live.length), sub: lakh(sum(live)), tone: "blue" },
      { label: "Fully approved", value: String(approved.length), sub: lakh(sum(approved)), tone: "green" },
      { label: "Waiting for approval", value: String(open.length), sub: lakh(sum(open)), tone: "amber" },
      { label: "Rejected", value: String(rejected.length), sub: lakh(sum(rejected)), tone: "red" },
      { label: "Paid", value: lakh(paid), sub: plural(pays.length, "payment"), tone: "indigo" },
      { label: "Approved, still to pay", value: lakh(unpaidApproved.reduce((s, r) => s + r.balance, 0)), sub: plural(unpaidApproved.length, "request"), tone: "gray" },
    ] }],
  });

  // 4. Where requests stand
  const statusBars: Bar[] = (["APPROVED", "PENDING", "QUERY", "REJECTED"] as const).map((s) => {
    const rs = live.filter((r) => r.status === s);
    return { label: STATUS[s], value: rs.length, display: `${rs.length}  ·  ${lakh(sum(rs))}`, tone: (s === "APPROVED" ? "green" : s === "REJECTED" ? "red" : "amber") as Tone };
  }).filter((b) => b.value > 0);
  const withBars: Bar[] = partners.map((p) => {
    const rs = open.filter((r) => r.approvals.some((a) => a.partnerUserId === p.userId && (a.decision === "PENDING" || a.decision === "QUERY")));
    return { label: p.displayName, value: rs.length, display: `${rs.length}  ·  ${lakh(sum(rs))}`, tone: "amber" as Tone };
  });
  slides.push({
    title: "Where the requests stand", subtitle: "Status of requests raised in the period, and whose approval the open ones wait for",
    blocks: [
      { kind: "bars", title: "By status (count · amount)", items: statusBars, empty: "No requests in this period" },
      { kind: "bars", title: "Waiting for approval from", items: withBars, empty: "Nothing is waiting" },
    ],
  });

  // 5. Payments vs approvals
  const groups: Bar[] = Array.from({ length: N + 1 }, (_, i) => N - i).map((n) => {
    const g = pays.filter(({ p }) => p.approvalsAtPayment === n);
    const amt = g.reduce((s, { p }) => s + p.amount, 0);
    return { label: n === N ? `All ${N} approvals` : `${n} of ${N} approvals`, value: amt, display: `${lakh(amt)}  ·  ${plural(g.length, "payment")}`,
      tone: (n === N ? "green" : n === N - 1 ? "amber" : "red") as Tone };
  });
  const early = pays.filter(({ p }) => p.approvalsAtPayment < p.partnersAtPayment);
  const rejPaid = pays.filter(({ r }) => r.status === "REJECTED");
  slides.push({
    title: "Payments vs approvals", subtitle: "How many partners had approved on the day each payment was made",
    blocks: [
      { kind: "bars", title: "Amount paid, by approvals at the time of payment", items: groups, empty: "No payments yet" },
      { kind: "bullets", title: "What this means", items: [
        early.length ? `${lakh(early.reduce((s, { p }) => s + p.amount, 0))} was paid in ${plural(early.length, "payment")} before every partner had approved`
          : "Every payment was made after all partners had approved",
        ...(early.length ? [(() => {
          const reqIds = new Set(early.map(({ r }) => r.id)), done = new Set(early.filter(({ r }) => r.status === "APPROVED").map(({ r }) => r.id));
          return `${done.size} of those ${plural(reqIds.size, "request")} ${done.size === 1 ? "is" : "are"} now fully approved`;
        })()] : []),
        rejPaid.length ? `⚠ ${lakh(rejPaid.reduce((s, { p }) => s + p.amount, 0))} was paid on requests that were later rejected` : "No money was paid on rejected requests",
      ] },
    ],
  });

  // 6. Spend by type
  const types = [...new Set(live.map((r) => r.type))].map((t) => {
    const rs = live.filter((r) => r.type === t);
    return { label: t, value: sum(rs), display: `${lakh(sum(rs))}  ·  ${rs.length}`, tone: "blue" as Tone };
  }).sort((a, b) => b.value - a.value).slice(0, 10);
  const projects = [...new Set(live.map((r) => r.projectName || "No project"))].map((p) => {
    const rs = live.filter((r) => (r.projectName || "No project") === p);
    return { label: p, value: sum(rs), display: `${lakh(sum(rs))}  ·  ${rs.length}`, tone: "indigo" as Tone };
  }).sort((a, b) => b.value - a.value).slice(0, 6);
  slides.push({
    title: "Where the money goes", subtitle: "Amount requested in the period (amount · number of requests)",
    blocks: [
      { kind: "bars", title: "By type", items: types, empty: "No requests in this period" },
      { kind: "bars", title: "By project", items: projects, empty: "No requests in this period" },
    ],
  });

  // 7. Trend
  const start = from || [...live].map((r) => day(r.raisedAt)).sort()[0] || today;
  const end = to && to < today ? to : today;
  const span = Math.max(0, daysBetween(start, end));
  const buckets: { label: string; s: string; e: string }[] = [];
  if (span <= 14) for (let d = start; d <= end; d = addDays(d, 1)) buckets.push({ label: formatDate(d).slice(0, 5), s: d, e: d });
  else if (span <= 120) for (let w = mondayOf(start); w <= end; w = addDays(w, 7)) buckets.push({ label: formatDate(w).slice(0, 5), s: w, e: addDays(w, 6) });
  else {
    let m = start.slice(0, 8) + "01";
    while (m <= end) {
      const d = new Date(m + "T00:00:00Z");
      const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
      buckets.push({ label: d.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }), s: m, e: addDays(next, -1) });
      m = next;
    }
  }
  const trend = buckets.slice(-16);
  const allPays = all.filter((r) => !isCancelled(r)).flatMap((r) => r.payments);
  slides.push({
    title: span <= 14 ? "Day by day: raised vs paid" : span <= 120 ? "Week by week: raised vs paid" : "Month by month: raised vs paid",
    subtitle: span <= 14 || span > 120 ? periodLabel : `${periodLabel} · weeks start on Monday`,
    blocks: [{ kind: "columns", title: "Amount (₹)", cats: trend.map((b) => b.label), series: [
      { name: "Raised", tone: "blue", values: trend.map((b) => sum(live.filter((r) => day(r.raisedAt) >= b.s && day(r.raisedAt) <= b.e))) },
      { name: "Paid", tone: "green", values: trend.map((b) => allPays.filter((p) => p.paidOn >= b.s && p.paidOn <= b.e).reduce((s, p) => s + p.amount, 0)) },
    ] }],
  });

  // 8. Approver turnaround
  slides.push({
    title: "Approvers", subtitle: "Decisions on requests raised in the period and the average time taken to approve",
    blocks: [{ kind: "table", head: ["Partner", "Approved", "Rejected", "Queries open", "Waiting now", "Avg time to approve"], right: [1, 2, 3, 4, 5],
      rows: partners.map((p) => {
        const mine = live.map((r) => ({ r, a: r.approvals.find((a) => a.partnerUserId === p.userId) })).filter((x) => x.a);
        const ok = mine.filter((x) => x.a!.decision === "APPROVED" && x.a!.actedAt);
        const avg = ok.length ? ok.reduce((s, x) => s + (Date.parse(x.a!.actedAt!) - Date.parse(x.r.raisedAt)) / 36e5, 0) / ok.length : null;
        return [p.displayName, String(ok.length), String(mine.filter((x) => x.a!.decision === "REJECTED").length),
          String(mine.filter((x) => x.a!.decision === "QUERY").length),
          String(mine.filter((x) => isOpen(x.r) && x.a!.decision === "PENDING").length), avg == null ? "—" : hrs(avg)];
      }), empty: "No partners are set up" }],
  });

  // 9. Waiting
  const waiting = [...open].sort((a, b) => a.raisedAt.localeCompare(b.raisedAt));
  slides.push({
    title: "Waiting for approval", subtitle: waiting.length > 12 ? `Oldest 12 of ${waiting.length}` : "Oldest first",
    blocks: [{ kind: "table", head: ["Request", "Raised", "Paid to", "Amount", "Waiting for", "Days"], right: [3, 5],
      rows: waiting.slice(0, 12).map((r) => [r.requestNo, formatDate(r.raisedAt), r.paidTo, inr(r.amount),
        r.approvals.filter((a) => a.decision === "PENDING" || a.decision === "QUERY").map((a) => a.partnerName + (a.decision === "QUERY" ? " (query)" : "")).join(", "),
        String(daysBetween(day(r.raisedAt), today))]), empty: "Nothing is waiting for approval 🎉" }],
  });

  // 10. Approved but not fully paid
  const toPay = [...unpaidApproved].sort((a, b) => (a.fullyApprovedAt || "").localeCompare(b.fullyApprovedAt || ""));
  slides.push({
    title: "Approved, still to be paid", subtitle: toPay.length > 12 ? `Oldest 12 of ${toPay.length}` : "Oldest approval first",
    blocks: [{ kind: "table", head: ["Request", "Approved on", "Paid to", "Amount", "Paid", "Balance"], right: [3, 4, 5],
      rows: toPay.slice(0, 12).map((r) => [r.requestNo, formatDate(r.fullyApprovedAt), r.paidTo, inr(r.amount), inr(r.paidAmount), inr(r.balance)]),
      empty: "Every approved request is fully paid" }],
  });

  // 11. Largest requests
  slides.push({
    title: "Largest requests", subtitle: periodLabel,
    blocks: [{ kind: "table", head: ["Request", "Raised", "Type", "Paid to", "Amount", "Status", "Paid"], right: [4, 6],
      rows: [...live].sort((a, b) => b.amount - a.amount).slice(0, 10).map((r) => [r.requestNo, formatDate(r.raisedAt), r.type, r.paidTo, inr(r.amount),
        STATUS[r.status] || r.status, r.paidAmount > 0 ? inr(r.paidAmount) : "—"]), empty: "No requests in this period" }],
  });

  // 12. Actions
  const actions: string[] = [];
  const stale = waiting.filter((r) => daysBetween(day(r.raisedAt), today) >= 3);
  if (stale.length) actions.push(`${plural(stale.length, "request")} (${lakh(sum(stale))}) have waited 3 days or more; the oldest is ${stale[0].requestNo}, ${daysBetween(day(stale[0].raisedAt), today)} days`);
  withBars.filter((b) => b.value > 0).sort((a, b) => b.value - a.value).forEach((b) => actions.push(`${b.label}: ${plural(b.value, "request")} waiting, ${b.display.split("·")[1].trim()}`));
  if (toPay.length) actions.push(`Accounts: ${lakh(toPay.reduce((s, r) => s + r.balance, 0))} approved but not yet paid across ${plural(toPay.length, "request")}`);
  if (early.length) actions.push(`Review ${plural(early.length, "payment")} made before full approval (${lakh(early.reduce((s, { p }) => s + p.amount, 0))})`);
  if (rejPaid.length) actions.push(`Recover or explain ${lakh(rejPaid.reduce((s, { p }) => s + p.amount, 0))} paid on rejected requests`);
  if (!actions.length) actions.push("Nothing needs attention: no delays, no unpaid approvals and no early payments");
  slides.push({ title: "What needs attention", subtitle: `As of ${formatDate(today)}`, blocks: [{ kind: "bullets", items: actions }] });

  return { title: "Finance Payments Vs Approvals", periodLabel, slides };
}

/* ---------------------------------------------------------------- on-screen viewer */

// Sizes are in cqw (percent of the slide's width), so a slide looks the same on a phone and on a projector
const fs = (n: number) => ({ fontSize: `${n}cqw` });
const toneBg: Record<Tone, string> = { blue: "#EFF6FF", green: "#F0FDF4", amber: "#FFFBEB", red: "#FEF2F2", gray: "#F3F4F6", indigo: "#EEF2FF" };

function BlockView({ b }: { b: Block }) {
  if (b.kind === "kpis") return (
    <div className="grid grid-cols-3 h-full" style={{ gap: "1.6cqw" }}>
      {b.items.map((k) => (
        <div key={k.label} className="rounded-[1cqw] flex flex-col justify-center" style={{ background: toneBg[k.tone || "gray"], borderLeft: `0.6cqw solid #${HEX[k.tone || "gray"]}`, padding: "1.4cqw 2cqw" }}>
          <div className="text-gray-600" style={fs(1.4)}>{k.label}</div>
          <div className="font-bold" style={{ ...fs(3.4), color: `#${HEX[k.tone || "gray"]}` }}>{k.value}</div>
          {k.sub && <div className="text-gray-600" style={fs(1.4)}>{k.sub}</div>}
        </div>
      ))}
    </div>
  );
  if (b.kind === "flow") return (
    <div className="flex items-stretch" style={{ gap: "0.6cqw" }}>
      {b.steps.map((s, i) => (
        <div key={s.title} className="flex items-center flex-1" style={{ gap: "0.6cqw" }}>
          <div className="flex-1 h-full rounded-[1cqw] text-white" style={{ background: i === 2 ? "#16A34A" : `#${NAVY}`, padding: "1.2cqw" }}>
            <div className="font-bold" style={fs(1.7)}>{s.title}</div>
            <div className="opacity-90 leading-snug" style={{ ...fs(1.2), marginTop: "0.5cqw" }}>{s.text}</div>
          </div>
          {i < b.steps.length - 1 && <div className="text-gray-400" style={fs(2.2)}>➜</div>}
        </div>
      ))}
    </div>
  );
  if (b.kind === "bullets") return (
    <div>
      {b.title && <div className="font-semibold text-gray-700" style={{ ...fs(1.7), marginBottom: "0.8cqw" }}>{b.title}</div>}
      <ul style={{ ...fs(1.55) }} className="space-y-[0.7cqw]">
        {b.items.map((t, i) => <li key={i} className="flex" style={{ gap: "1cqw" }}><span style={{ color: `#${HEX.blue}` }}>●</span><span className="text-gray-800 leading-snug">{t}</span></li>)}
      </ul>
    </div>
  );
  if (b.kind === "bars") {
    const max = Math.max(1, ...b.items.map((x) => x.value));
    return (
      <div>
        <div className="font-semibold text-gray-700" style={{ ...fs(1.6), marginBottom: "1cqw" }}>{b.title}</div>
        {!b.items.length || b.items.every((x) => !x.value) ? <div className="text-gray-400" style={fs(1.4)}>{b.empty}</div> : (
          <div className="space-y-[0.9cqw]">
            {b.items.map((x) => (
              <div key={x.label}>
                <div className="flex justify-between text-gray-700" style={fs(1.3)}><span className="truncate">{x.label}</span><span className="font-semibold whitespace-nowrap" style={{ marginLeft: "1cqw" }}>{x.display}</span></div>
                <div className="bg-gray-100 rounded-full overflow-hidden" style={{ height: "1.1cqw", marginTop: "0.3cqw" }}>
                  <div className="h-full rounded-full" style={{ width: `${(x.value / max) * 100}%`, background: `#${HEX[x.tone || "blue"]}` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (b.kind === "columns") {
    const max = Math.max(1, ...b.series.flatMap((s) => s.values));
    return (
      <div className="h-full flex flex-col">
        <div className="flex items-center text-gray-600" style={{ ...fs(1.3), gap: "2cqw" }}>
          {b.series.map((s) => <span key={s.name} className="flex items-center" style={{ gap: "0.5cqw" }}><span className="inline-block rounded-sm" style={{ width: "1.2cqw", height: "1.2cqw", background: `#${HEX[s.tone]}` }} />{s.name}</span>)}
          <span className="ml-auto">highest {lakh(max)}</span>
        </div>
        <div className="flex-1 flex items-end border-b border-gray-300" style={{ gap: "1cqw", marginTop: "1cqw" }}>
          {b.cats.map((c, i) => (
            <div key={c + i} className="flex-1 h-full flex items-end justify-center" style={{ gap: "0.2cqw" }} title={b.series.map((s) => `${s.name}: ${inr(s.values[i])}`).join(" · ")}>
              {b.series.map((s) => <div key={s.name} className="flex-1 rounded-t" style={{ height: `${(s.values[i] / max) * 100}%`, minHeight: s.values[i] ? "0.3cqw" : 0, background: `#${HEX[s.tone]}` }} />)}
            </div>
          ))}
        </div>
        <div className="flex text-gray-500" style={{ ...fs(1.05), gap: "1cqw", marginTop: "0.4cqw" }}>{b.cats.map((c, i) => <div key={c + i} className="flex-1 text-center truncate">{c}</div>)}</div>
      </div>
    );
  }
  return (
    <div>
      {b.title && <div className="font-semibold text-gray-700" style={{ ...fs(1.6), marginBottom: "0.8cqw" }}>{b.title}</div>}
      {!b.rows.length ? <div className="text-gray-500" style={fs(1.6)}>{b.empty}</div> : (
        <table className="w-full" style={fs(1.2)}>
          <thead><tr className="text-white" style={{ background: `#${NAVY}` }}>{b.head.map((h, i) => <th key={h} className={`font-semibold ${b.right?.includes(i) ? "text-right" : "text-left"}`} style={{ padding: "0.5cqw 0.8cqw" }}>{h}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => (
            <tr key={i} className={i % 2 ? "bg-gray-50" : ""}>{r.map((c, j) => <td key={j} className={`${b.right?.includes(j) ? "text-right whitespace-nowrap" : ""} text-gray-800`} style={{ padding: "0.45cqw 0.8cqw" }}>{c}</td>)}</tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

function SlideView({ s, n, total }: { s: Slide; n: number; total: number }) {
  return (
    <div className="w-full aspect-video bg-white shadow-xl rounded-md overflow-hidden relative" style={{ containerType: "inline-size" }}>
      {s.cover ? (
        <div className="h-full flex flex-col justify-center text-white" style={{ background: `linear-gradient(135deg, #${NAVY}, #2563EB)`, padding: "5cqw 7cqw" }}>
          <div className="opacity-80" style={fs(1.6)}>Arcadia Premium</div>
          <div className="font-bold leading-tight" style={{ ...fs(4.6), marginTop: "1cqw" }}>{s.title}</div>
          <div className="opacity-90" style={{ ...fs(1.9), marginTop: "1cqw" }}>{s.subtitle}</div>
          <ul className="space-y-[0.6cqw]" style={{ ...fs(1.6), marginTop: "3.5cqw" }}>{(s.blocks[0] as { items: string[] }).items.map((t) => <li key={t}>• {t}</li>)}</ul>
        </div>
      ) : (
        <div className="h-full flex flex-col" style={{ padding: "2.6cqw 3.2cqw 2cqw" }}>
          <div className="font-bold" style={{ ...fs(2.7), color: `#${NAVY}` }}>{s.title}</div>
          {s.subtitle && <div className="text-gray-500" style={{ ...fs(1.35), marginTop: "0.3cqw" }}>{s.subtitle}</div>}
          <div className="flex-1 min-h-0 flex flex-col" style={{ marginTop: "2cqw", gap: "2.2cqw" }}>
            {s.blocks.length === 2 && s.blocks[0].kind !== "flow" ? (
              <div className="grid grid-cols-2 h-full" style={{ gap: "3cqw" }}>{s.blocks.map((b, i) => <BlockView key={i} b={b} />)}</div>
            ) : s.blocks.map((b, i) => <div key={i} className={b.kind === "kpis" || b.kind === "columns" ? "flex-1 min-h-0" : ""}><BlockView b={b} /></div>)}
          </div>
        </div>
      )}
      <div className={`absolute ${s.cover ? "text-white/70" : "text-gray-400"}`} style={{ ...fs(1.1), right: "2cqw", bottom: "1.2cqw" }}>{n} / {total}</div>
    </div>
  );
}

export function DeckViewer({ deck, onClose, onDownload, downloading }: { deck: Deck; onClose: () => void; onDownload: () => void; downloading: boolean }) {
  const [i, setI] = useState(0);
  const total = deck.slides.length;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") setI((x) => Math.min(total - 1, x + 1));
      else if (e.key === "ArrowLeft" || e.key === "PageUp") setI((x) => Math.max(0, x - 1));
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [total, onClose]);
  // Swipe left / right on phones
  const [touchX, setTouchX] = useState<number | null>(null);
  return (
    <div className="fixed inset-0 z-[80] bg-gray-900 flex flex-col">
      <div className="flex items-center gap-2 px-3 py-2 text-white text-sm">
        <span className="font-semibold truncate mr-auto">📽 {deck.title} · {deck.periodLabel}</span>
        <button onClick={onDownload} disabled={downloading} className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-50 whitespace-nowrap">{downloading ? "Preparing…" : "⬇ Download PPT"}</button>
        <button onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/15 text-lg leading-none" aria-label="Close">✕</button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center px-2 sm:px-6"
        onTouchStart={(e) => setTouchX(e.touches[0].clientX)}
        onTouchEnd={(e) => { if (touchX == null) return; const dx = e.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 40) setI((x) => Math.max(0, Math.min(total - 1, x + (dx < 0 ? 1 : -1)))); setTouchX(null); }}>
        <div className="w-full" style={{ maxWidth: "min(100%, calc((100vh - 140px) * 16 / 9))" }}>
          <SlideView s={deck.slides[i]} n={i + 1} total={total} />
        </div>
      </div>
      <div className="flex items-center justify-center gap-3 py-3 text-white">
        <button onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0} className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-30">◀ Prev</button>
        <div className="hidden sm:flex gap-1.5">{deck.slides.map((_, j) => <button key={j} onClick={() => setI(j)} className={`w-2.5 h-2.5 rounded-full ${j === i ? "bg-white" : "bg-white/30"}`} aria-label={`Slide ${j + 1}`} />)}</div>
        <span className="sm:hidden text-sm">{i + 1} / {total}</span>
        <button onClick={() => setI((x) => Math.min(total - 1, x + 1))} disabled={i === total - 1} className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-30">Next ▶</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- PowerPoint file */

export async function downloadDeck(deck: Deck) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 × 7.5 in
  pptx.title = `${deck.title} – ${deck.periodLabel}`;
  pptx.company = "Arcadia Premium";
  const W = 13.33, X = 0.55, CW = W - 2 * X, FONT = "Calibri";
  const total = deck.slides.length;

  deck.slides.forEach((s, n) => {
    const sl = pptx.addSlide();
    if (s.cover) {
      sl.background = { color: NAVY };
      sl.addText("Arcadia Premium", { x: 0.9, y: 1.3, w: 11, h: 0.5, fontFace: FONT, fontSize: 18, color: "BFD3F2" });
      sl.addText(s.title, { x: 0.9, y: 1.8, w: 11.5, h: 1.2, fontFace: FONT, fontSize: 44, bold: true, color: "FFFFFF" });
      sl.addText(s.subtitle || "", { x: 0.9, y: 3.0, w: 11.5, h: 0.6, fontFace: FONT, fontSize: 20, color: "DCE7F7" });
      sl.addText((s.blocks[0] as { items: string[] }).items.map((t) => ({ text: `•  ${t}`, options: { breakLine: true } })),
        { x: 0.9, y: 4.0, w: 11.5, h: 2.6, fontFace: FONT, fontSize: 18, color: "FFFFFF", valign: "top", paraSpaceAfter: 6 });
      return;
    }
    sl.background = { color: "FFFFFF" };
    sl.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.12, fill: { color: "2563EB" }, line: { color: "2563EB" } });
    sl.addText(s.title, { x: X, y: 0.3, w: CW, h: 0.65, fontFace: FONT, fontSize: 30, bold: true, color: NAVY });
    if (s.subtitle) sl.addText(s.subtitle, { x: X, y: 0.92, w: CW, h: 0.4, fontFace: FONT, fontSize: 14, color: "6B7280" });
    sl.addText(`${deck.title} · ${deck.periodLabel}    ${n + 1} / ${total}`, { x: X, y: 7.05, w: CW, h: 0.3, fontFace: FONT, fontSize: 10, color: "9CA3AF", align: "right" });

    const top = 1.5, bottom = 6.9;
    const twoCols = s.blocks.length === 2 && s.blocks[0].kind !== "flow";
    let y = top;
    s.blocks.forEach((b, bi) => {
      const box = twoCols
        ? { x: X + bi * (CW / 2 + 0.2), y: top, w: CW / 2 - 0.2, h: bottom - top }
        : b.kind === "flow" ? { x: X, y, w: CW, h: 1.9 } : { x: X, y, w: CW, h: bottom - y };
      if (!twoCols) y += b.kind === "flow" ? 2.25 : 0;
      drawBlock(b, box);
    });

    function drawBlock(b: Block, r: { x: number; y: number; w: number; h: number }) {
      if (b.kind === "kpis") {
        const cols = 3, gap = 0.3, cw = (r.w - gap * (cols - 1)) / cols, rows = Math.ceil(b.items.length / cols), ch = Math.min(2.3, (r.h - gap * (rows - 1)) / rows);
        b.items.forEach((k, i) => {
          const cx = r.x + (i % cols) * (cw + gap), cy = r.y + Math.floor(i / cols) * (ch + gap), t = k.tone || "gray";
          sl.addShape(pptx.ShapeType.rect, { x: cx, y: cy, w: cw, h: ch, fill: { color: toneBg[t].slice(1) }, line: { color: toneBg[t].slice(1) } });
          sl.addShape(pptx.ShapeType.rect, { x: cx, y: cy, w: 0.09, h: ch, fill: { color: HEX[t] }, line: { color: HEX[t] } });
          sl.addText(k.label, { x: cx + 0.3, y: cy + 0.25, w: cw - 0.4, h: 0.4, fontFace: FONT, fontSize: 15, color: "4B5563" });
          sl.addText(k.value, { x: cx + 0.3, y: cy + 0.7, w: cw - 0.4, h: 0.85, fontFace: FONT, fontSize: 34, bold: true, color: HEX[t] });
          if (k.sub) sl.addText(k.sub, { x: cx + 0.3, y: cy + 1.55, w: cw - 0.4, h: 0.4, fontFace: FONT, fontSize: 15, color: "4B5563" });
        });
      } else if (b.kind === "flow") {
        const n = b.steps.length, gap = 0.35, cw = (r.w - gap * (n - 1)) / n;
        b.steps.forEach((st, i) => {
          const cx = r.x + i * (cw + gap), color = i === 2 ? "16A34A" : NAVY;
          sl.addShape(pptx.ShapeType.roundRect, { x: cx, y: r.y, w: cw, h: r.h, fill: { color }, line: { color }, rectRadius: 0.12 });
          sl.addText([{ text: st.title, options: { bold: true, fontSize: 17, breakLine: true } }, { text: st.text, options: { fontSize: 12 } }],
            { x: cx + 0.1, y: r.y + 0.1, w: cw - 0.2, h: r.h - 0.2, fontFace: FONT, color: "FFFFFF", valign: "top", paraSpaceAfter: 4 });
          if (i < n - 1) sl.addShape(pptx.ShapeType.rightArrow, { x: cx + cw + 0.04, y: r.y + r.h / 2 - 0.13, w: gap - 0.08, h: 0.26, fill: { color: "9CA3AF" }, line: { color: "9CA3AF" } });
        });
      } else if (b.kind === "bullets") {
        let by = r.y;
        if (b.title) { sl.addText(b.title, { x: r.x, y: by, w: r.w, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: "374151" }); by += 0.45; }
        sl.addText(b.items.map((t) => ({ text: t, options: { bullet: { code: "25CF" }, breakLine: true } })),
          { x: r.x, y: by, w: r.w, h: r.h - (by - r.y), fontFace: FONT, fontSize: b.items.length > 5 ? 15 : 18, color: "1F2937", valign: "top", paraSpaceAfter: 8 });
      } else if (b.kind === "bars") {
        sl.addText(b.title, { x: r.x, y: r.y, w: r.w, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: "374151" });
        const items = b.items.filter((x) => x.value > 0);
        if (!items.length) { sl.addText(b.empty || "No data", { x: r.x, y: r.y + 0.5, w: r.w, h: 0.4, fontFace: FONT, fontSize: 14, color: "9CA3AF" }); return; }
        // Native bar chart, so the numbers stay editable in PowerPoint; the label column shows count · amount
        const rows = items.length, h = Math.min(r.h - 0.5, 0.55 * rows + 0.3);
        // A horizontal bar chart draws its first category at the bottom, so pass the list reversed to keep the slide's order
        const up = [...items].reverse();
        sl.addChart(pptx.ChartType.bar, [{ name: b.title, labels: up.map((x) => x.label), values: up.map((x) => x.value) }], {
          x: r.x, y: r.y + 0.45, w: r.w * 0.62, h, barDir: "bar", valAxisHidden: true, valGridLine: { style: "none" },
          catAxisLabelFontSize: 12, catAxisLabelFontFace: FONT, chartColors: up.map((x) => HEX[x.tone || "blue"]), showLegend: false, barGapWidthPct: 40,
        });
        sl.addText(items.map((x) => ({ text: x.display, options: { breakLine: true } })), {
          x: r.x + r.w * 0.63, y: r.y + 0.45 + 0.15, w: r.w * 0.37, h: h - 0.3, fontFace: FONT, fontSize: 12, color: "374151", valign: "top",
          lineSpacing: ((h - 0.3) / rows) * 72,
        });
      } else if (b.kind === "columns") {
        sl.addChart(pptx.ChartType.bar, b.series.map((s) => ({ name: s.name, labels: b.cats, values: s.values })), {
          x: r.x, y: r.y, w: r.w, h: r.h, barDir: "col", barGrouping: "clustered", chartColors: b.series.map((s) => HEX[s.tone]),
          showLegend: true, legendPos: "t", legendFontSize: 12, catAxisLabelFontSize: 11, valAxisLabelFontSize: 10,
          valAxisLabelFormatCode: "[>=10000000]0.00,,,\" Cr\";[>=100000]0.0,,\" L\";#,##0", valGridLine: { color: "E5E7EB", style: "solid", size: 0.5 },
        });
      } else {
        let ty = r.y;
        if (b.title) { sl.addText(b.title, { x: r.x, y: ty, w: r.w, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: "374151" }); ty += 0.45; }
        if (!b.rows.length) { sl.addText(b.empty || "None", { x: r.x, y: ty, w: r.w, h: 0.6, fontFace: FONT, fontSize: 20, color: "6B7280" }); return; }
        const align = (i: number) => (b.right?.includes(i) ? "right" : "left") as "right" | "left";
        sl.addTable([
          b.head.map((h, i) => ({ text: h, options: { bold: true, color: "FFFFFF", fill: { color: NAVY }, align: align(i) } })),
          ...b.rows.map((row, ri) => row.map((c, i) => ({ text: c, options: { align: align(i), fill: { color: ri % 2 ? "F9FAFB" : "FFFFFF" } } }))),
        ], { x: r.x, y: ty, w: r.w, fontFace: FONT, fontSize: b.rows.length > 8 ? 11 : 13, color: "1F2937", border: { type: "solid", pt: 0.5, color: "E5E7EB" }, rowH: 0.36, autoPage: false });
      }
    }
  });

  const stamp = new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" }).replace(/\//g, "-");
  await pptx.writeFile({ fileName: `Finance Payments Vs Approvals ${deck.periodLabel.replace(/[\\/:*?"<>|]/g, "-")} ${stamp}.pptx` });
}
