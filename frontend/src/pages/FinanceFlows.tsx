/**
 * Arcadia Financials: Finance InFlow (money received), the balance strip, Reports, Vendor Invoices, Vendor Balances,
 * and the "pending to this vendor" box of the Raise a Request form. The OutFlow requests themselves live in
 * FinanceApprovalsPage.
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import api from "../services/api";
import { openFilePopup } from "../components/FilePopup";
import { formatDate } from "../utils/date";
import { downloadXlsxBook, type SheetSpec } from "../utils/sheetjs";
import type { Req } from "./FinanceApprovalsPage";

/* ---------------------------------------------------------------- attachments */

function FileLink({ path, name, className }: { path: string; name: string; className?: string }) {
  return <button type="button" onClick={() => openFilePopup(path, name)} title={name} className={className ?? "px-1"}>📎</button>;
}

/* ---------------------------------------------------------------- types */

export interface Receipt {
  id: number; receivedOn: string; amount: number; receivedFrom: string; category: string; unitRef: string | null;
  mode: string | null; reference: string | null; remarks: string | null; attachmentName: string | null;
  createdByName: string | null; createdAt: string | null; updatedByName: string | null; updatedAt: string | null;
}
export interface ReceiptData { receipts: Receipt[]; categories: string[]; modes: string[]; payers: string[] }
export interface Invoice {
  id: number; vendorName: string; vendorType: string | null; invoiceNo: string; invoiceDate: string; dueDate: string | null;
  taxableAmount: number | null; gstAmount: number | null; amount: number; projectName: string | null; description: string | null;
  attachmentName: string | null; createdByName: string | null; cancelled: boolean; cancelReason: string | null;
  paid: number; inRequest: number; balance: number; free: number;
  requests: { requestId: number; requestNo: string; status: string; amount: number; paid: number }[];
}
export interface VendorSum {
  name: string; vendorType: string | null; invoiced: number; paid: number; inRequest: number; pending: number; advancePaid: number;
  notRequested: number; invoices: number; overdue: number; oldestUnpaid: string | null;
}
export interface InvoiceData { invoices: Invoice[]; vendors: VendorSum[] }
interface StatementRow { date: string; kind: "INVOICE" | "PAYMENT"; text: string; invoice: number | null; paid: number | null; balance: number; requestId: number | null }

/* ---------------------------------------------------------------- helpers */

export const inr = (v: number) => (v < 0 ? "− " : "") + "₹ " + Math.round(Math.abs(v)).toLocaleString("en-IN");
const num = (v: number) => Math.round(v).toLocaleString("en-IN");
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mondayOf = (iso: string) => { const d = new Date(iso + "T00:00:00Z"); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };
const monthEnd = (ym: string) => { const d = new Date(ym + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : "");
const errOf = (e: any) => e?.response?.data?.error || e?.message || "Something went wrong";
const chip = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap";
const inp = "w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base sm:text-sm bg-white";
const sm = "border border-gray-300 rounded-lg px-2 py-1.5 text-sm bg-white";
const toNum = (s: string) => Number(String(s).replace(/,/g, "")) || 0;
const isCancelledReq = (r: Req) => r.status === "CANCELLED" || r.status === "WITHDRAWN";
const stamp = () => formatDate(todayIso()).replace(/\//g, "-");
const sheet = (name: string, rows: Record<string, unknown>[]): SheetSpec => {
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return { name, rows: [headers, ...rows.map((r) => headers.map((h) => (r[h] as string | number | null) ?? ""))] };
};
const CAT_CHIP = ["bg-green-100 text-green-800", "bg-emerald-100 text-emerald-800", "bg-purple-100 text-purple-800", "bg-sky-100 text-sky-800", "bg-teal-100 text-teal-800", "bg-lime-100 text-lime-800"];
const catChip = (c: string) => (c === "Opening balance" ? "bg-blue-100 text-blue-800" : CAT_CHIP[[...c].reduce((s, ch) => s + ch.charCodeAt(0), 0) % CAT_CHIP.length]);

/**
 * Money that has left, or is committed to leave, the account. A request counts in full on the day both partners
 * approved it; money paid before that (early payments, or on a request later rejected) counts on the day it was paid.
 */
export interface OutEvent { date: string; amount: number; req: Req; kind: "APPROVED" | "PAID" }
export function outEvents(reqs: Req[]): OutEvent[] {
  const out: OutEvent[] = [];
  for (const r of reqs) {
    if (isCancelledReq(r)) continue;
    if (r.status === "APPROVED") {
      const ad = day(r.fullyApprovedAt) || day(r.raisedAt);
      const early = r.payments.filter((p) => p.paidOn < ad);
      early.forEach((p) => out.push({ date: p.paidOn, amount: p.amount, req: r, kind: "PAID" }));
      const rest = r.amount - early.reduce((s, p) => s + p.amount, 0);
      if (rest > 0.004) out.push({ date: ad, amount: rest, req: r, kind: "APPROVED" });
    } else {
      r.payments.forEach((p) => out.push({ date: p.paidOn, amount: p.amount, req: r, kind: "PAID" }));
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
const allPayments = (reqs: Req[]) => reqs.filter((r) => !isCancelledReq(r)).flatMap((r) => r.payments.map((p) => ({ p, r })));

/* ---------------------------------------------------------------- balance strip */

export function BalanceStrip({ reqs, receipts }: { reqs: Req[]; receipts: Receipt[] }) {
  const received = receipts.reduce((s, r) => s + r.amount, 0);
  const opening = receipts.filter((r) => r.category === "Opening balance").reduce((s, r) => s + r.amount, 0);
  const out = outEvents(reqs).reduce((s, e) => s + e.amount, 0);
  const paid = allPayments(reqs).reduce((s, { p }) => s + p.amount, 0);
  const approvedUnpaid = reqs.filter((r) => r.status === "APPROVED").reduce((s, r) => s + Math.max(0, r.balance), 0);
  const open = reqs.filter((r) => r.status === "PENDING" || r.status === "QUERY");
  const waiting = open.reduce((s, r) => s + Math.max(0, r.balance), 0);
  const avail = received - out;
  // how the raised total splits: OutFlow + still waiting + rejected and never paid = raised (cancelled left out)
  const live = reqs.filter((r) => !isCancelledReq(r));
  const raised = live.reduce((s, r) => s + r.amount, 0);
  const rejectedUnpaid = live.filter((r) => r.status === "REJECTED").reduce((s, r) => s + Math.max(0, r.balance), 0);
  const box = "bg-white rounded-xl shadow-sm p-3 sm:p-4 border-l-4";
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
      <div className={`${box} border-green-500`}><div className="text-xs text-gray-500">Total Received (InFlow)</div>
        <div className="text-lg sm:text-2xl font-bold text-green-700">{inr(received)}</div>
        <div className="text-[11px] text-gray-500">{opening ? `incl. opening balance ${inr(opening)}` : `${receipts.length} receipt(s)`}</div></div>
      <div className={`${box} border-red-500`}><div className="text-xs text-gray-500">OutFlow (approved 2 of 2, or paid)</div>
        <div className="text-lg sm:text-2xl font-bold text-red-600">{inr(out)}</div>
        <div className="text-[11px] text-gray-500">{inr(paid)} paid · {inr(approvedUnpaid)} approved, not yet paid</div>
        <div className="text-[11px] text-gray-500 mt-1 border-t pt-1" title="Cancelled requests are left out">Raised {inr(raised)} ({live.length}) = OutFlow + {inr(waiting)} waiting{rejectedUnpaid > 0.004 ? ` + ${inr(rejectedUnpaid)} rejected` : ""}</div></div>
      <div className={`${box} border-blue-600 ring-2 ring-blue-100`}><div className="text-xs text-gray-500">Available Balance</div>
        <div className={`text-lg sm:text-2xl font-bold ${avail < 0 ? "text-red-600" : "text-blue-700"}`}>{inr(avail)}</div>
        <div className="text-[11px] text-gray-500">= Received − OutFlow</div></div>
      <div className={`${box} border-amber-400`}><div className="text-xs text-gray-500">Waiting for approval</div>
        <div className="text-lg sm:text-2xl font-bold text-amber-600">{inr(waiting)}</div>
        <div className="text-[11px] text-gray-500">{open.length} request(s) · not deducted yet{waiting > 0 ? ` · after these: ${inr(avail - waiting)}` : ""}</div></div>
    </div>
  );
}

/* ---------------------------------------------------------------- InFlow */

export function InflowTab({ data, reqs, admin, addOpen, setAddOpen, onChanged, onError, flash }: {
  data: ReceiptData; reqs: Req[]; admin: boolean; addOpen: boolean; setAddOpen: (b: boolean) => void;
  onChanged: () => Promise<void>; onError: (e: string) => void; flash: (t: string) => void;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [mode, setMode] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [combined, setCombined] = useState(false);
  const [edit, setEdit] = useState<Receipt | null>(null);

  const events = useMemo(() => outEvents(reqs), [reqs]);
  type Row = { date: string; credit: number; debit: number; rc?: Receipt; ev?: OutEvent; key: string };
  const rows = useMemo(() => {
    const all: Row[] = data.receipts.map((r) => ({ date: r.receivedOn, credit: r.amount, debit: 0, rc: r, key: "r" + r.id }));
    if (combined) events.forEach((e, i) => all.push({ date: e.date, credit: 0, debit: e.amount, ev: e, key: "e" + i }));
    all.sort((a, b) => a.date.localeCompare(b.date) || (a.rc ? 0 : 1) - (b.rc ? 0 : 1));
    return all;
  }, [data.receipts, events, combined]);
  const text = (r: Row) => (r.rc ? [r.rc.receivedFrom, r.rc.category, r.rc.unitRef, r.rc.reference, r.rc.remarks, r.rc.mode]
    : [r.ev!.req.requestNo, r.ev!.req.paidTo, r.ev!.req.vendorType, r.ev!.req.purpose]).join(" ").toLowerCase();
  const before = rows.filter((r) => from && r.date < from);
  const opening = before.reduce((s, r) => s + r.credit - r.debit, 0);
  const inRange = rows.filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
  let run = opening;
  const withBal = inRange.map((r) => { run += r.credit - r.debit; return { ...r, bal: run }; });
  const filtersOn = !!(q || cat || mode);
  const shown = withBal.filter((r) => (!q || text(r).includes(q.toLowerCase()))
    && (!cat || (r.rc ? r.rc.category === cat : false)) && (!mode || (r.rc ? r.rc.mode === mode : false)));
  const credit = shown.reduce((s, r) => s + r.credit, 0), debit = shown.reduce((s, r) => s + r.debit, 0);

  const exportXlsx = async () => {
    try {
      await downloadXlsxBook(`Finance InFlow ${stamp()}.xlsx`, [sheet("Statement", shown.map((r) => ({
        "Date": formatDate(r.date), "Particulars": r.rc ? r.rc.receivedFrom : `${r.ev!.req.requestNo} · ${r.ev!.req.paidTo}`,
        "Category": r.rc ? r.rc.category : `OutFlow · ${r.ev!.req.vendorType || r.ev!.req.type}`, "Villa / plot": r.rc?.unitRef || "",
        "Mode": r.rc?.mode || (r.ev?.kind === "APPROVED" ? "Approved" : "Paid"), "Reference": r.rc?.reference || "",
        "Credit (₹)": r.credit || "", "Debit (₹)": r.debit || "", "Balance (₹)": filtersOn ? "" : Math.round(r.bal), "Remarks": r.rc?.remarks || "",
      })))]);
    } catch (e) { onError(errOf(e)); }
  };
  const remove = async (r: Receipt) => {
    const reason = window.prompt(`Remove the receipt of ${inr(r.amount)} from ${r.receivedFrom}? It stays on record but is left out of every total.\n\nReason:`);
    if (!reason?.trim()) return;
    try { await api.post(`/finance-approvals/receipts/${r.id}/remove`, { reason }); flash("Receipt removed"); await onChanged(); } catch (e) { onError(errOf(e)); }
  };

  return (
    <section className="space-y-3">
      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap gap-2 items-center text-sm">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Search name, reference, remarks" className={`${sm} w-full sm:w-60`} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} className={sm}><option value="">All categories</option>{data.categories.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={mode} onChange={(e) => setMode(e.target.value)} className={sm}><option value="">All modes</option>{data.modes.map((c) => <option key={c}>{c}</option>)}</select>
        <label className="flex items-center gap-1 text-gray-500">From <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={sm} /></label>
        <label className="flex items-center gap-1 text-gray-500">To <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={sm} /></label>
        <label className="flex items-center gap-1.5 sm:ml-auto"><input type="checkbox" checked={combined} onChange={(e) => setCombined(e.target.checked)} /> Show OutFlow too (full statement)</label>
        <button onClick={() => void exportXlsx()} className="px-3 py-1.5 rounded-lg border">⬇ Excel</button>
        <button onClick={() => setAddOpen(true)} className="px-3 py-1.5 rounded-lg bg-green-600 text-white font-semibold">+ Add Receipt</button>
      </div>
      {filtersOn && <p className="text-xs text-gray-500 -mt-1">Balance column is hidden while a search / category / mode filter is on (it would skip rows).</p>}

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-100 text-gray-600 text-xs uppercase">
            <tr><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Particulars</th><th className="px-3 py-2 text-left">Category</th>
              <th className="px-3 py-2 text-left">Mode / Ref no.</th><th className="px-3 py-2 text-right">Credit (In)</th>
              {combined && <th className="px-3 py-2 text-right">Debit (Out)</th>}{!filtersOn && <th className="px-3 py-2 text-right">Balance</th>}<th className="px-3 py-2"></th></tr>
          </thead>
          <tbody className="divide-y">
            {from && !filtersOn && <tr className="bg-blue-50/50"><td className="px-3 py-2 whitespace-nowrap">{formatDate(from)}</td><td className="px-3 py-2 font-semibold" colSpan={3}>Opening balance (b/f)</td><td />{combined && <td />}<td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{inr(opening)}</td><td /></tr>}
            {shown.map((r) => r.rc ? (
              <tr key={r.key} className="align-top">
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.date)}</td>
                <td className="px-3 py-2"><b>{r.rc.receivedFrom}</b>{(r.rc.unitRef || r.rc.remarks) && <div className="text-xs text-gray-500">{[r.rc.unitRef, r.rc.remarks].filter(Boolean).join(" · ")}</div>}</td>
                <td className="px-3 py-2"><span className={`${chip} ${catChip(r.rc.category)}`}>{r.rc.category}</span></td>
                <td className="px-3 py-2">{r.rc.mode}{r.rc.reference && <div className="text-xs text-gray-500 break-all">{r.rc.reference}</div>}</td>
                <td className="px-3 py-2 text-right text-green-700 font-semibold whitespace-nowrap">{num(r.credit)}</td>
                {combined && <td />}
                {!filtersOn && <td className="px-3 py-2 text-right whitespace-nowrap">{num(r.bal)}</td>}
                <td className="px-3 py-2 whitespace-nowrap text-right">
                  {r.rc.attachmentName && <FileLink path={`/finance-approvals/receipts/${r.rc.id}/attachment`} name={r.rc.attachmentName} />}
                  <button onClick={() => setEdit(r.rc!)} title="Edit" className="px-1 text-gray-500 hover:text-blue-700">✎</button>
                  {admin && <button onClick={() => void remove(r.rc!)} title="Remove (admin)" className="px-1 text-gray-400 hover:text-red-600">🗑</button>}
                </td>
              </tr>
            ) : (
              <tr key={r.key} className="bg-red-50/40 align-top">
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.date)}</td>
                <td className="px-3 py-2"><b>{r.ev!.req.requestNo} · {r.ev!.req.paidTo}</b><div className="text-xs text-gray-500">{r.ev!.req.purpose}</div></td>
                <td className="px-3 py-2"><span className={`${chip} bg-red-100 text-red-700`}>OutFlow · {r.ev!.req.vendorType || r.ev!.req.type}</span></td>
                <td className="px-3 py-2 text-xs text-gray-600">{r.ev!.kind === "APPROVED" ? "Approved 2 of 2" : r.ev!.req.status === "REJECTED" ? "Paid (request rejected)" : "Paid"}</td>
                <td />
                <td className="px-3 py-2 text-right text-red-600 font-semibold whitespace-nowrap">{num(r.debit)}</td>
                {!filtersOn && <td className="px-3 py-2 text-right whitespace-nowrap">{num(r.bal)}</td>}
                <td />
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-gray-400">{data.receipts.length ? "Nothing matches the filters" : "No receipts yet. Start with \"+ Add Receipt\" — first the opening balance of the current account."}</td></tr>}
          </tbody>
          {shown.length > 0 && (
            <tfoot className="bg-gray-50 font-semibold text-sm">
              <tr><td className="px-3 py-2" colSpan={4}>{shown.filter((r) => r.rc).length} receipt(s){combined ? ` · ${shown.filter((r) => r.ev).length} outflow row(s)` : ""}</td>
                <td className="px-3 py-2 text-right text-green-700 whitespace-nowrap">{inr(credit)}</td>{combined && <td className="px-3 py-2 text-right text-red-600 whitespace-nowrap">{inr(debit)}</td>}
                {!filtersOn && <td className="px-3 py-2 text-right whitespace-nowrap">Closing {inr(shown[shown.length - 1].bal)}</td>}<td /></tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-gray-500">Running balance counts only the rows above (receipts{combined ? " and outflow" : ""}). Tick "Show OutFlow too" for the full current-account statement.</p>
      {(addOpen || edit) && <ReceiptModal data={data} r={edit} onClose={() => { setAddOpen(false); setEdit(null); }}
        onSaved={async (msg) => { setAddOpen(false); setEdit(null); flash(msg); await onChanged(); }} />}
    </section>
  );
}

function ReceiptModal({ data, r, onClose, onSaved }: { data: ReceiptData; r: Receipt | null; onClose: () => void; onSaved: (msg: string) => Promise<void> }) {
  const first = data.receipts.length === 0;
  const [f, setF] = useState({
    receivedOn: r?.receivedOn || todayIso(), amount: r ? String(r.amount) : "", receivedFrom: r?.receivedFrom || (first ? "Arcadia current account" : ""),
    category: r?.category || (first ? "Opening balance" : ""), unitRef: r?.unitRef || "", mode: r?.mode || (first ? "Other" : data.modes[0]),
    reference: r?.reference || "", remarks: r?.remarks || "",
  });
  const [newCat, setNewCat] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const amt = toNum(f.amount);
  const save = async () => {
    setErr("");
    if (!(amt > 0)) return setErr("Enter the amount received");
    if (!f.receivedFrom.trim()) return setErr("Enter who the money was received from");
    if (!f.category.trim()) return setErr("Choose the category");
    if (file && file.size > 15 * 1024 * 1024) return setErr("The proof is larger than 15 MB");
    setSaving(true);
    try {
      const body = { ...f, amount: amt };
      const saved = (r ? await api.put<Receipt>(`/finance-approvals/receipts/${r.id}`, body) : await api.post<Receipt>("/finance-approvals/receipts", body)).data;
      if (file) {
        const fd = new FormData(); fd.append("file", file);
        try { await api.post(`/finance-approvals/receipts/${saved.id}/attachment`, fd); }
        catch (e) { await onSaved(`Receipt saved, but the proof could not be attached: ${errOf(e)}`); return; }
      }
      await onSaved(r ? "Receipt updated" : `Receipt of ${inr(amt)} added`);
    } catch (e) { setErr(errOf(e)); }
    setSaving(false);
  };
  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 sm:p-5 space-y-3 text-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center"><h2 className="text-lg font-bold">⬇ {r ? "Edit receipt" : "Add Receipt (money received)"}</h2><button onClick={onClose} className="text-2xl leading-none px-2">&times;</button></div>
        {first && !r && <div className="p-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs">First entry: enter the <b>opening balance</b> of the Arcadia current account on the date you start from. Every later receipt and payment builds on it.</div>}
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1"><span className="text-xs text-gray-500">Date received *</span><input type="date" value={f.receivedOn} max={todayIso()} onChange={(e) => set("receivedOn", e.target.value)} className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Amount (₹) *</span><input inputMode="decimal" value={f.amount} onChange={(e) => set("amount", e.target.value)} className={inp} />
            {amt > 0 && <span className="text-xs text-gray-500">{inr(amt)}</span>}</label>
          <label className="space-y-1 col-span-2"><span className="text-xs text-gray-500">Received from *</span>
            <input list="fin-payers" value={f.receivedFrom} onChange={(e) => set("receivedFrom", e.target.value)} maxLength={200} placeholder="Customer / partner / bank name" className={inp} />
            <datalist id="fin-payers">{data.payers.map((p) => <option key={p} value={p} />)}</datalist></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Category *</span>
            {newCat ? <span className="flex gap-1"><input autoFocus value={f.category} onChange={(e) => set("category", e.target.value)} maxLength={60} placeholder="New category" className={inp} /><button type="button" onClick={() => { setNewCat(false); set("category", ""); }} className="px-2 text-gray-500">✕</button></span>
              : <select value={f.category} onChange={(e) => { if (e.target.value === "__new__") { setNewCat(true); set("category", ""); } else set("category", e.target.value); }} className={inp}>
                <option value="">— choose —</option>{data.categories.map((c) => <option key={c}>{c}</option>)}<option value="__new__">+ Add new…</option></select>}</label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Villa / plot (optional)</span><input value={f.unitRef} onChange={(e) => set("unitRef", e.target.value)} maxLength={60} placeholder="e.g. 167E-12" className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Mode *</span><select value={f.mode} onChange={(e) => set("mode", e.target.value)} className={inp}>{data.modes.map((m) => <option key={m}>{m}</option>)}</select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">UTR / Cheque no.{f.category === "Opening balance" || ["Auto credit", "Cash deposit"].includes(f.mode) ? "" : " *"}</span><input value={f.reference} onChange={(e) => set("reference", e.target.value)} maxLength={100} className={inp} /></label>
          <label className="space-y-1 col-span-2"><span className="text-xs text-gray-500">Remarks</span><textarea rows={2} value={f.remarks} onChange={(e) => set("remarks", e.target.value)} maxLength={2000} className={inp} /></label>
          <label className="col-span-2 border-2 border-dashed rounded-lg p-3 text-center text-gray-500 cursor-pointer hover:bg-gray-50">
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.doc,.docx" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            {file ? <>📎 {file.name}</> : r?.attachmentName ? <>📎 {r.attachmentName} (choose a file to replace)</> : "📎 Proof: bank screenshot / cheque copy / receipt (optional)"}
          </label>
        </div>
        {err && <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">{err}</div>}
        <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2"><button onClick={onClose} className="px-4 py-2.5 sm:py-2 rounded-lg border">Cancel</button>
          <button onClick={() => void save()} disabled={saving} className="px-4 py-2.5 sm:py-2 rounded-lg bg-green-600 text-white font-semibold disabled:opacity-50">{saving ? "Saving…" : "Save receipt"}</button></div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Reports */

type RMode = "day" | "week" | "month" | "year" | "dates" | "months";
const R_MODES: [RMode, string][] = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"], ["dates", "Between dates"], ["months", "Between months"]];

export function ReportsTab({ reqs, receipts, inv, onError }: { reqs: Req[]; receipts: Receipt[]; inv: InvoiceData | null; onError: (e: string) => void }) {
  const t = todayIso();
  const [mode, setMode] = useState<RMode>("month");
  const [a, setA] = useState(t);
  const [b, setB] = useState(t);
  const [ma, setMa] = useState(t.slice(0, 7));
  const [mb, setMb] = useState(t.slice(0, 7));
  const [yr, setYr] = useState(t.slice(0, 4));
  const [open, setOpen] = useState<string | null>(null);

  const [from, to] = mode === "day" ? [a, a] : mode === "week" ? [mondayOf(a), addDays(mondayOf(a), 6)] : mode === "month" ? [ma + "-01", monthEnd(ma)]
    : mode === "year" ? [yr + "-01-01", yr + "-12-31"] : mode === "dates" ? [a <= b ? a : b, a <= b ? b : a] : [(ma <= mb ? ma : mb) + "-01", monthEnd(ma <= mb ? mb : ma)];
  const label = from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
  const bucketOf = (d: string) => (mode === "year" || mode === "months" ? d.slice(0, 7) : d);
  const bucketName = (k: string) => (k.length === 7 ? new Date(k + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) : formatDate(k));

  const events = useMemo(() => outEvents(reqs), [reqs]);
  const pays = useMemo(() => allPayments(reqs), [reqs]);
  const inP = (d: string) => d >= from && d <= to;
  const opening = receipts.filter((r) => r.receivedOn < from).reduce((s, r) => s + r.amount, 0) - events.filter((e) => e.date < from).reduce((s, e) => s + e.amount, 0);
  const rc = receipts.filter((r) => inP(r.receivedOn));
  const ev = events.filter((e) => inP(e.date));
  const pp = pays.filter(({ p }) => inP(p.paidOn));
  const received = rc.reduce((s, r) => s + r.amount, 0), out = ev.reduce((s, e) => s + e.amount, 0), paid = pp.reduce((s, { p }) => s + p.amount, 0);
  const closing = opening + received - out;

  const group = <T,>(xs: T[], key: (x: T) => string, amt: (x: T) => number) => {
    const m = new Map<string, { n: number; amt: number }>();
    xs.forEach((x) => { const k = key(x) || "(not set)"; const g = m.get(k) || { n: 0, amt: 0 }; g.n++; g.amt += amt(x); m.set(k, g); });
    return [...m.entries()].map(([k, g]) => ({ k, ...g })).sort((p, q) => q.amt - p.amt);
  };
  const byCat = group(rc, (r) => r.category, (r) => r.amount);
  const byPayer = group(rc, (r) => r.receivedFrom, (r) => r.amount);
  const byVType = group(ev, (e) => e.req.vendorType || e.req.type, (e) => e.amount);
  const vendorsOut = useMemo(() => {
    const m = new Map<string, { name: string; type: string; out: number; paid: number }>();
    const g = (r: Req) => { const k = r.paidTo.toLowerCase(); if (!m.has(k)) m.set(k, { name: r.paidTo, type: r.vendorType || r.type, out: 0, paid: 0 }); return m.get(k)!; };
    ev.forEach((e) => { g(e.req).out += e.amount; });
    pp.forEach(({ p, r }) => { g(r).paid += p.amount; });
    return [...m.values()].sort((x, y) => y.out - x.out);
  }, [ev, pp]);
  const pendingOf = (name: string) => inv?.vendors.find((v) => v.name.toLowerCase() === name.toLowerCase())?.pending;

  const buckets = useMemo(() => {
    const keys = new Set<string>();
    rc.forEach((r) => keys.add(bucketOf(r.receivedOn))); ev.forEach((e) => keys.add(bucketOf(e.date))); pp.forEach(({ p }) => keys.add(bucketOf(p.paidOn)));
    let bal = opening;
    return [...keys].sort().map((k) => {
      const r = rc.filter((x) => bucketOf(x.receivedOn) === k), e = ev.filter((x) => bucketOf(x.date) === k), p = pp.filter((x) => bucketOf(x.p.paidOn) === k);
      const inA = r.reduce((s, x) => s + x.amount, 0), outA = e.reduce((s, x) => s + x.amount, 0);
      const row = { k, opening: bal, received: inA, out: outA, paid: p.reduce((s, x) => s + x.p.amount, 0), r, e, p, closing: bal + inA - outA };
      bal = row.closing;
      return row;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, mode, receipts, events, pays]);

  const summaryText = [
    `Arcadia Financials — ${label}`, `Opening balance: ${inr(opening)}`, `Received: ${inr(received)} (${rc.length})`,
    `OutFlow (approved / paid): ${inr(out)} · actually paid ${inr(paid)}`, `Closing balance: ${inr(closing)}`,
    ...(byVType.length ? ["", "Went out by vendor type:", ...byVType.map((x) => `• ${x.k}: ${inr(x.amt)}`)] : []),
  ].join("\n");
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: "Arcadia Financials", text: summaryText });
      else { await navigator.clipboard.writeText(summaryText); window.alert("Summary copied. Paste it into WhatsApp or mail."); }
    } catch { /* closed */ }
  };
  const exportXlsx = async () => {
    try {
      await downloadXlsxBook(`Arcadia Financials ${label.replace(/\//g, "-")}.xlsx`, [
        sheet("Summary", [{ "Period": label, "Opening (₹)": Math.round(opening), "Received (₹)": Math.round(received), "OutFlow (₹)": Math.round(out), "Paid out (₹)": Math.round(paid), "Closing (₹)": Math.round(closing) }]),
        sheet("By period", buckets.map((x) => ({ "Period": bucketName(x.k), "Opening (₹)": Math.round(x.opening), "Received (₹)": Math.round(x.received), "OutFlow (₹)": Math.round(x.out), "Paid out (₹)": Math.round(x.paid), "Closing (₹)": Math.round(x.closing) }))),
        sheet("Received", rc.map((r) => ({ "Date": formatDate(r.receivedOn), "Received from": r.receivedFrom, "Category": r.category, "Villa / plot": r.unitRef || "", "Mode": r.mode || "", "Reference": r.reference || "", "Amount (₹)": r.amount, "Remarks": r.remarks || "" }))),
        sheet("OutFlow", ev.map((e) => ({ "Date": formatDate(e.date), "Request": e.req.requestNo, "Vendor": e.req.paidTo, "Vendor type": e.req.vendorType || "", "Purpose": e.req.purpose, "Counted as": e.kind === "APPROVED" ? "Approved 2 of 2" : "Paid", "Amount (₹)": e.amount }))),
        sheet("Paid to whom", vendorsOut.map((v) => ({ "Vendor": v.name, "Type": v.type, "OutFlow (₹)": Math.round(v.out), "Paid in period (₹)": Math.round(v.paid), "Invoices pending now (₹)": pendingOf(v.name) ?? "" }))),
      ]);
    } catch (e) { onError(errOf(e)); }
  };

  const bars = (xs: { k: string; n: number; amt: number }[], color: string, empty: string) => {
    const max = Math.max(1, ...xs.map((x) => x.amt));
    return xs.length ? xs.map((x) => (
      <div key={x.k}><div className="flex justify-between gap-2"><span className="truncate">{x.k} <span className="text-gray-400">({x.n})</span></span><b className="whitespace-nowrap">{inr(x.amt)}</b></div>
        <div className="h-2 bg-gray-100 rounded mt-0.5"><div className={`h-2 rounded ${color}`} style={{ width: `${(x.amt / max) * 100}%` }} /></div></div>
    )) : <p className="text-gray-400">{empty}</p>;
  };
  const tile = (l: string, v: string, cls = "", sub = "", ring = "") => (
    <div className={`bg-white rounded-xl shadow-sm p-3 ${ring}`}><div className="text-xs text-gray-500">{l}</div><div className={`text-lg sm:text-xl font-bold ${cls}`}>{v}</div>{sub && <div className="text-[11px] text-gray-500">{sub}</div>}</div>
  );

  return (
    <section className="space-y-3">
      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap gap-2 items-center text-sm print:hidden">
        <div className="flex flex-wrap gap-1 bg-gray-100 rounded-lg p-1">
          {R_MODES.map(([k, l]) => <button key={k} onClick={() => { setMode(k); setOpen(null); }} className={`px-3 py-1 rounded-md ${mode === k ? "bg-white shadow font-semibold" : ""}`}>{l}</button>)}
        </div>
        {(mode === "day" || mode === "week") && <label className="flex items-center gap-1 text-gray-500">{mode === "week" ? "Any day in the week" : "Date"} <input type="date" value={a} onChange={(e) => setA(e.target.value)} className={sm} /></label>}
        {mode === "month" && <input type="month" value={ma} onChange={(e) => setMa(e.target.value)} className={sm} />}
        {mode === "year" && <input type="number" min={2000} max={2100} value={yr} onChange={(e) => setYr(e.target.value)} className={`${sm} w-24`} />}
        {mode === "dates" && <><input type="date" value={a} onChange={(e) => setA(e.target.value)} className={sm} /><span className="text-gray-500">to</span><input type="date" value={b} onChange={(e) => setB(e.target.value)} className={sm} /></>}
        {mode === "months" && <><input type="month" value={ma} onChange={(e) => setMa(e.target.value)} className={sm} /><span className="text-gray-500">to</span><input type="month" value={mb} onChange={(e) => setMb(e.target.value)} className={sm} /></>}
        <span className="text-xs text-gray-500">{label}</span>
        <div className="sm:ml-auto flex flex-wrap gap-2">
          <button onClick={() => void exportXlsx()} className="px-3 py-1.5 rounded-lg border">⬇ Excel</button>
          <button onClick={() => window.print()} className="px-3 py-1.5 rounded-lg border">🖨 Print / PDF</button>
          <button onClick={() => void share()} className="px-3 py-1.5 rounded-lg border">📤 Share summary</button>
        </div>
      </div>
      <h2 className="hidden print:block text-lg font-bold">Arcadia Financials — {label}</h2>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
        {tile("Opening balance", inr(opening))}
        {tile("Received", "+ " + inr(received), "text-green-700", `${rc.length} receipt(s)`)}
        {tile("OutFlow (approved / paid)", "− " + inr(out), "text-red-600", `${new Set(ev.map((e) => e.req.id)).size} request(s) · ${inr(paid)} actually paid`)}
        {tile("Closing balance", inr(closing), closing < 0 ? "text-red-600" : "text-blue-700", "", "ring-2 ring-blue-100")}
        {tile("Net for period", (received - out >= 0 ? "▲ " : "▼ ") + inr(Math.abs(received - out)), received - out >= 0 ? "text-green-700" : "text-red-600")}
      </div>

      {/* Received on the left; Went out and Paid to whom stacked on the right. Each panel scrolls on its own, both ways. */}
      <div className="grid lg:grid-cols-2 gap-3 lg:h-[36rem]">
        <div className="bg-white rounded-xl shadow-sm text-sm flex flex-col min-h-0 h-[28rem] lg:h-auto">
          <h3 className="font-semibold px-4 pt-3 pb-2 border-b">⬇ Received — by category</h3>
          <div className="flex-1 min-h-0 overflow-auto px-4 py-2">
            <div className="min-w-[26rem] space-y-2">
              {bars(byCat, "bg-green-600", "Nothing received in this period")}
              <h4 className="font-semibold pt-2">Received from</h4>
              <table className="w-full"><tbody className="divide-y">
                {byPayer.map((x) => <tr key={x.k}><td className="py-1 whitespace-nowrap pr-3">{x.k}</td><td className="text-right text-gray-500">{x.n}</td><td className="text-right font-semibold whitespace-nowrap pl-3">{inr(x.amt)}</td></tr>)}
                {!byPayer.length && <tr><td className="py-1 text-gray-400">—</td></tr>}
              </tbody></table>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-3 min-h-0">
          <div className="bg-white rounded-xl shadow-sm text-sm flex flex-col min-h-0 h-[17rem] lg:h-auto lg:flex-1">
            <h3 className="font-semibold px-4 pt-3 pb-2 border-b">⬆ Went out — by vendor type</h3>
            <div className="flex-1 min-h-0 overflow-auto px-4 py-2"><div className="min-w-[26rem] space-y-2">{bars(byVType, "bg-red-500", "Nothing went out in this period")}</div></div>
          </div>
          <div className="bg-white rounded-xl shadow-sm text-sm flex flex-col min-h-0 h-[17rem] lg:h-auto lg:flex-1">
            <h3 className="font-semibold px-4 pt-3 pb-2 border-b">💸 Paid to whom</h3>
            <div className="flex-1 min-h-0 overflow-auto px-4 pb-2">
              <table className="w-full min-w-[30rem]">
                <thead className="text-xs text-gray-500 sticky top-0 bg-white"><tr><th className="text-left font-medium py-1.5">Vendor / company</th><th className="text-right font-medium">OutFlow</th><th className="text-right font-medium">Paid</th><th className="text-right font-medium">Invoices pending now</th></tr></thead>
                <tbody className="divide-y">
                  {vendorsOut.map((v) => { const pend = pendingOf(v.name); return (
                    <tr key={v.name}><td className="py-1 whitespace-nowrap pr-3">{v.name}<div className="text-[11px] text-gray-500">{v.type}</div></td><td className="text-right whitespace-nowrap pl-2">{num(v.out)}</td>
                      <td className="text-right whitespace-nowrap text-green-700 pl-2">{num(v.paid)}</td><td className={`text-right whitespace-nowrap font-semibold pl-2 ${pend ? "text-amber-600" : "text-gray-400"}`}>{pend ? num(pend) : "—"}</td></tr>); })}
                  {!vendorsOut.length && <tr><td className="py-1 text-gray-400">—</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-4">
        <h3 className="font-semibold mb-2">{mode === "year" || mode === "months" ? "Month by month" : "Day by day"}</h3>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-gray-100 text-gray-600 text-xs uppercase"><tr><th className="px-3 py-2 text-left">{mode === "year" || mode === "months" ? "Month" : "Date"}</th><th className="px-3 py-2 text-right">Opening</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">OutFlow</th><th className="px-3 py-2 text-right">Paid out</th><th className="px-3 py-2 text-right">Closing</th></tr></thead>
          <tbody className="divide-y">
            {buckets.map((x) => (
              <Fragment key={x.k}>
                <tr onClick={() => setOpen(open === x.k ? null : x.k)} className="cursor-pointer hover:bg-blue-50">
                  <td className="px-3 py-2 whitespace-nowrap">{open === x.k ? "▾" : "▸"} {bucketName(x.k)}</td><td className="px-3 py-2 text-right whitespace-nowrap">{num(x.opening)}</td>
                  <td className="px-3 py-2 text-right text-green-700 whitespace-nowrap">{x.received ? num(x.received) : "—"}</td><td className="px-3 py-2 text-right text-red-600 whitespace-nowrap">{x.out ? num(x.out) : "—"}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{x.paid ? num(x.paid) : "—"}</td><td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{num(x.closing)}</td>
                </tr>
                {open === x.k && (
                  <tr><td colSpan={6} className="bg-gray-50 px-3 py-2 text-xs">
                    {x.r.map((r) => <div key={"r" + r.id} className="flex justify-between gap-2 py-0.5"><span>{formatDate(r.receivedOn)} · ⬇ {r.receivedFrom} · {r.category}{r.reference ? ` · ${r.reference}` : ""}</span><b className="text-green-700 whitespace-nowrap">+ {num(r.amount)}</b></div>)}
                    {x.e.map((e, i) => <div key={"e" + i} className="flex justify-between gap-2 py-0.5"><span>{formatDate(e.date)} · ⬆ {e.req.requestNo} · {e.req.paidTo} · {e.kind === "APPROVED" ? "approved 2 of 2" : "paid"}</span><b className="text-red-600 whitespace-nowrap">− {num(e.amount)}</b></div>)}
                    {x.p.filter(({ r }) => !x.e.some((e) => e.req.id === r.id && e.kind === "PAID")).map(({ p, r }) => <div key={"p" + p.id} className="flex justify-between gap-2 py-0.5 text-gray-500"><span>{formatDate(p.paidOn)} · 💸 paid {r.requestNo} · {r.paidTo} · {p.mode} {p.reference}</span><span className="whitespace-nowrap">{num(p.amount)}</span></div>)}
                  </td></tr>
                )}
              </Fragment>
            ))}
            {!buckets.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-400">No money in or out in this period</td></tr>}
          </tbody>
        </table></div>
        <p className="text-xs text-gray-500 mt-2">Click a row for its receipts and payments. OutFlow counts a request in full on the day both partners approved it (money paid before that counts on the day paid). "Paid out" is the money that actually left the bank.</p>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Vendor Invoices */

const invStatus = (i: Invoice): [string, string] => {
  if (i.cancelled) return ["Cancelled", "bg-gray-200 text-gray-600 line-through"];
  if (i.balance <= 0.004) return ["Paid", "bg-green-100 text-green-800"];
  if (i.paid > 0) return ["Part-paid", "bg-blue-100 text-blue-700"];
  if (i.inRequest > 0) return ["In request", "bg-amber-100 text-amber-800"];
  if (i.dueDate && i.dueDate < todayIso()) return ["Overdue", "bg-red-600 text-white"];
  return ["Unpaid", "bg-red-100 text-red-700"];
};

export function InvoicesTab({ data, vendorTypes, vendors, canEdit, full, projects, onChanged, onOpenReq, onError, flash }: {
  data: InvoiceData; vendorTypes: string[]; vendors: { name: string; vendorType: string | null }[]; canEdit: boolean; full: boolean; projects: string[];
  onChanged: () => Promise<void>; onOpenReq: (id: number) => void; onError: (e: string) => void; flash: (t: string) => void;
}) {
  const [q, setQ] = useState("");
  const [vt, setVt] = useState("");
  const [st, setSt] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [edit, setEdit] = useState<Invoice | "new" | null>(null);
  const rows = data.invoices.filter((i) => (showCancelled || !i.cancelled) && (!vt || i.vendorType === vt) && (!st || invStatus(i)[0] === st)
    && (!q || [i.vendorName, i.invoiceNo, i.description, i.projectName].join(" ").toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.id - a.id);
  const live = rows.filter((i) => !i.cancelled);
  const tot = (k: "amount" | "paid" | "balance") => live.reduce((s, i) => s + i[k], 0);
  const cancel = async (i: Invoice) => {
    const reason = window.prompt(`Cancel invoice ${i.invoiceNo} of ${i.vendorName} (${inr(i.amount)})? It stays on record.\n\nReason:`);
    if (!reason?.trim()) return;
    try { await api.post(`/finance-approvals/invoices/${i.id}/cancel`, { reason }); flash("Invoice cancelled"); await onChanged(); } catch (e) { onError(errOf(e)); }
  };
  const exportXlsx = async () => {
    try {
      await downloadXlsxBook(`Vendor Invoices ${stamp()}.xlsx`, [sheet("Invoices", rows.map((i) => ({
        "Invoice date": formatDate(i.invoiceDate), "Invoice no.": i.invoiceNo, "Vendor": i.vendorName, "Vendor type": i.vendorType || "", "Project": i.projectName || "",
        "Description": i.description || "", "Due date": i.dueDate ? formatDate(i.dueDate) : "", "Before GST (₹)": i.taxableAmount ?? "", "GST (₹)": i.gstAmount ?? "",
        "Invoice total (₹)": i.amount, "Paid (₹)": i.paid, "In a request (₹)": i.inRequest, "Balance (₹)": i.balance, "Status": invStatus(i)[0],
        "Requests": i.requests.map((r) => r.requestNo).join(", "),
      })))]);
    } catch (e) { onError(errOf(e)); }
  };
  return (
    <section className="space-y-3">
      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap gap-2 items-center text-sm">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Vendor, invoice no., description" className={`${sm} w-full sm:w-60`} />
        <select value={vt} onChange={(e) => setVt(e.target.value)} className={sm}><option value="">All vendor types</option>{[...new Set(data.invoices.map((i) => i.vendorType).filter(Boolean) as string[])].sort().map((v) => <option key={v}>{v}</option>)}</select>
        <select value={st} onChange={(e) => setSt(e.target.value)} className={sm}><option value="">All statuses</option>{["Unpaid", "Overdue", "In request", "Part-paid", "Paid"].map((s) => <option key={s}>{s}</option>)}</select>
        <label className="flex items-center gap-1.5 text-gray-600"><input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> Show cancelled</label>
        <button onClick={() => void exportXlsx()} className="px-3 py-1.5 rounded-lg border sm:ml-auto">⬇ Excel</button>
        <button onClick={() => setEdit("new")} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">+ Add Invoice</button>
      </div>
      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-100 text-gray-600 text-xs uppercase"><tr>
            <th className="px-3 py-2 text-left">Invoice date</th><th className="px-3 py-2 text-left">Invoice no.</th><th className="px-3 py-2 text-left">Vendor</th><th className="px-3 py-2 text-left">Due</th>
            <th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2 text-left">Status / requests</th><th /></tr></thead>
          <tbody className="divide-y">
            {rows.map((i) => { const [s, c] = invStatus(i); return (
              <tr key={i.id} className={`align-top ${i.cancelled ? "opacity-60" : ""}`}>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(i.invoiceDate)}</td>
                <td className="px-3 py-2 font-semibold">{i.invoiceNo}{i.description && <div className="text-xs text-gray-500 font-normal">{i.description}</div>}</td>
                <td className="px-3 py-2"><b>{i.vendorName}</b><div className="text-xs text-gray-500">{[i.vendorType, i.projectName].filter(Boolean).join(" · ")}</div></td>
                <td className="px-3 py-2 whitespace-nowrap">{i.dueDate ? formatDate(i.dueDate) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{num(i.amount)}{i.gstAmount ? <div className="text-[11px] text-gray-500">incl. GST {num(i.gstAmount)}</div> : null}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap text-green-700">{i.paid ? num(i.paid) : "—"}</td>
                <td className={`px-3 py-2 text-right whitespace-nowrap font-semibold ${i.balance > 0 ? "text-red-600" : "text-gray-400"}`}>{i.balance > 0 ? num(i.balance) : "—"}
                  {i.inRequest > 0 && <div className="text-[11px] text-amber-600 font-normal">{num(i.inRequest)} in a request</div>}</td>
                <td className="px-3 py-2"><span className={`${chip} ${c}`}>{s}</span>
                  {i.requests.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{i.requests.map((r) => <button key={r.requestId + "-" + r.amount} onClick={() => onOpenReq(r.requestId)} className="text-[11px] text-blue-700 underline">{r.requestNo}</button>)}</div>}
                  {i.cancelled && i.cancelReason && <div className="text-[11px] text-gray-500">{i.cancelReason}</div>}</td>
                <td className="px-3 py-2 whitespace-nowrap text-right">
                  {i.attachmentName && <FileLink path={`/finance-approvals/invoices/${i.id}/attachment`} name={i.attachmentName} />}
                  {canEdit && !i.cancelled && <button onClick={() => setEdit(i)} title="Edit" className="px-1 text-gray-500 hover:text-blue-700">✎</button>}
                  {canEdit && !i.cancelled && i.paid === 0 && i.inRequest === 0 && <button onClick={() => void cancel(i)} title="Cancel invoice" className="px-1 text-gray-400 hover:text-red-600">✕</button>}
                </td>
              </tr>); })}
            {!rows.length && <tr><td colSpan={9} className="px-3 py-8 text-center text-gray-400">{data.invoices.length ? "Nothing matches the filters" : "No vendor invoices yet. Add each invoice as it arrives with \"+ Add Invoice\"."}</td></tr>}
          </tbody>
          {live.length > 0 && <tfoot className="bg-gray-50 font-semibold"><tr><td className="px-3 py-2" colSpan={4}>{live.length} invoice(s)</td>
            <td className="px-3 py-2 text-right whitespace-nowrap">{inr(tot("amount"))}</td><td className="px-3 py-2 text-right whitespace-nowrap text-green-700">{inr(tot("paid"))}</td><td className="px-3 py-2 text-right whitespace-nowrap text-red-600">{inr(tot("balance"))}</td><td colSpan={2} /></tr></tfoot>}
        </table>
      </div>
      <p className="text-xs text-gray-500">Paid and Balance fill in by themselves when a payment request raised against the invoice is paid under 💰 Payments. The same invoice no. can't be entered twice for one vendor.</p>
      {edit && <InvoiceModal inv={edit === "new" ? null : edit} vendorTypes={vendorTypes} vendors={vendors} full={full} projects={projects} onClose={() => setEdit(null)}
        onSaved={async (msg) => { setEdit(null); flash(msg); await onChanged(); }} />}
    </section>
  );
}

function InvoiceModal({ inv, vendorTypes, vendors: vendors0, full, projects, onClose, onSaved }: {
  inv: Invoice | null; vendorTypes: string[]; vendors: { name: string; vendorType: string | null }[]; full: boolean; projects: string[];
  onClose: () => void; onSaved: (msg: string) => Promise<void>;
}) {
  const [f, setF] = useState({
    vendorType: inv?.vendorType || "", vendorName: inv?.vendorName || "", invoiceNo: inv?.invoiceNo || "", invoiceDate: inv?.invoiceDate || todayIso(),
    dueDate: inv?.dueDate || "", taxableAmount: inv?.taxableAmount != null ? String(inv.taxableAmount) : "", gstAmount: inv?.gstAmount != null ? String(inv.gstAmount) : "",
    amount: inv ? String(inv.amount) : "", projectName: inv?.projectName || (projects.find((p) => /arcadia/i.test(p)) || ""), description: inv?.description || "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [vendors, setVendors] = useState(vendors0);
  const [addV, setAddV] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const amt = toNum(f.amount), tx = toNum(f.taxableAmount), gst = toNum(f.gstAmount);
  const shownVendors = f.vendorType ? vendors.filter((v) => !v.vendorType || v.vendorType === f.vendorType) : vendors;
  const save = async () => {
    setErr("");
    if (!f.vendorName.trim()) return setErr("Choose the vendor (or + Add new vendor)");
    if (!f.vendorType.trim()) return setErr("The vendor has no vendor type: edit it under 🏢 Vendors");
    if (!f.invoiceNo.trim()) return setErr("Enter the invoice number");
    if (!(amt > 0)) return setErr("Enter the invoice total");
    if (!inv && !file) return setErr("Attach the invoice copy (PDF or photo)");
    if (file && file.size > 15 * 1024 * 1024) return setErr("The invoice copy is larger than 15 MB");
    setSaving(true);
    try {
      const body = { ...f, amount: amt, taxableAmount: f.taxableAmount ? tx : null, gstAmount: f.gstAmount ? gst : null, dueDate: f.dueDate || null };
      const saved = (inv ? await api.put<Invoice>(`/finance-approvals/invoices/${inv.id}`, body) : await api.post<Invoice>("/finance-approvals/invoices", body)).data;
      if (file) {
        const fd = new FormData(); fd.append("file", file);
        try { await api.post(`/finance-approvals/invoices/${saved.id}/attachment`, fd); }
        catch (e) { await onSaved(`Invoice saved, but the copy could not be attached: ${errOf(e)}. Edit it to try again.`); return; }
      }
      await onSaved(inv ? "Invoice updated" : `Invoice ${saved.invoiceNo} of ${saved.vendorName} added`);
    } catch (e) { setErr(errOf(e)); }
    setSaving(false);
  };
  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 sm:p-5 space-y-3 text-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center"><h2 className="text-lg font-bold">🧾 {inv ? "Edit invoice" : "Add Vendor Invoice"}</h2><button onClick={onClose} className="text-2xl leading-none px-2">&times;</button></div>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1"><span className="text-xs text-gray-500">Vendor type</span>
            <select value={f.vendorType} onChange={(e) => setF((x) => ({ ...x, vendorType: e.target.value, vendorName: vendors.some((o) => o.name === x.vendorName && (!o.vendorType || o.vendorType === e.target.value)) ? x.vendorName : "" }))} disabled={!!inv?.requests.length} className={inp}>
              <option value="">All types</option>{[...new Set([...vendorTypes, f.vendorType].filter(Boolean))].map((v) => <option key={v}>{v}</option>)}</select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Vendor / company *</span>
            <select value={f.vendorName} disabled={!!inv?.requests.length} onChange={(e) => { const v = e.target.value; if (v === "__new__") { setAddV(true); return; } const t = vendors.find((o) => o.name === v)?.vendorType; setF((x) => ({ ...x, vendorName: v, vendorType: t || x.vendorType })); }} className={inp}>
              <option value="">— choose —</option>{(f.vendorName && !shownVendors.some((v) => v.name === f.vendorName) ? [{ name: f.vendorName, vendorType: f.vendorType }, ...shownVendors] : shownVendors).map((v) => <option key={v.name} value={v.name}>{v.name}{!f.vendorType && v.vendorType ? ` (${v.vendorType})` : ""}</option>)}
              <option value="__new__">+ Add new vendor…</option></select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Invoice no. *</span><input value={f.invoiceNo} onChange={(e) => set("invoiceNo", e.target.value)} maxLength={60} placeholder="as printed" className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Invoice date *</span><input type="date" value={f.invoiceDate} max={todayIso()} onChange={(e) => set("invoiceDate", e.target.value)} className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Amount before GST</span><input inputMode="decimal" value={f.taxableAmount} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, taxableAmount: v, amount: x.gstAmount || v ? String(toNum(v) + toNum(x.gstAmount)) : x.amount })); }} placeholder="optional" className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">GST</span><input inputMode="decimal" value={f.gstAmount} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, gstAmount: v, amount: x.taxableAmount ? String(toNum(x.taxableAmount) + toNum(v)) : x.amount })); }} placeholder="optional" className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Invoice total (₹) *</span><input inputMode="decimal" value={f.amount} onChange={(e) => set("amount", e.target.value)} className={`${inp} font-semibold`} />
            {amt > 0 && <span className="text-xs text-gray-500">{inr(amt)}</span>}</label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Due date</span><input type="date" value={f.dueDate} min={f.invoiceDate} onChange={(e) => set("dueDate", e.target.value)} className={inp} /></label>
          <label className="space-y-1 col-span-2"><span className="text-xs text-gray-500">Project</span>
            <select value={f.projectName} onChange={(e) => set("projectName", e.target.value)} className={inp}><option value="">—</option>{projects.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="space-y-1 col-span-2"><span className="text-xs text-gray-500">Description</span><input value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={2000} placeholder="e.g. 12 MT TMT 12 mm" className={inp} /></label>
          <label className="col-span-2 border-2 border-dashed rounded-lg p-3 text-center text-gray-500 cursor-pointer hover:bg-gray-50">
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.doc,.docx" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            {file ? <>📎 {file.name}</> : inv?.attachmentName ? <>📎 {inv.attachmentName} (choose a file to replace)</> : "📎 Invoice copy (PDF / photo) *"}
          </label>
        </div>
        {err && <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">{err}</div>}
        <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2"><button onClick={onClose} className="px-4 py-2.5 sm:py-2 rounded-lg border">Cancel</button>
          <button onClick={() => void save()} disabled={saving} className="px-4 py-2.5 sm:py-2 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50">{saving ? "Saving…" : "Save invoice"}</button></div>
        {addV && <VendorModal v={null} vendorTypes={vendorTypes} full={full} presetType={f.vendorType} onClose={() => setAddV(false)}
          onSaved={async (name, type) => { setAddV(false); setVendors((xs) => [...xs, { name, vendorType: type }]); setF((x) => ({ ...x, vendorName: name, vendorType: type })); }} />}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Vendor Balances */

export function VendorBalancesTab({ data, start, onOpenReq, onError }: { data: InvoiceData; start?: string; onOpenReq: (id: number) => void; onError: (e: string) => void }) {
  const [sel, setSel] = useState<string>(start || "");
  const [rows, setRows] = useState<StatementRow[] | null>(null);
  const vs = [...data.vendors].sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name));
  const sum = (k: keyof VendorSum) => vs.reduce((s, v) => s + (v[k] as number), 0);
  const overdue = vs.reduce((s, v) => s + v.overdue, 0);
  useEffect(() => {
    if (!sel) { setRows(null); return; }
    let live = true;
    api.get<StatementRow[]>("/finance-approvals/vendors/statement", { params: { name: sel } }).then((r) => { if (live) setRows(r.data); }).catch((e) => onError(errOf(e)));
    return () => { live = false; };
  }, [sel, data, onError]);
  const v = vs.find((x) => x.name === sel);
  const exportXlsx = async () => {
    if (!rows) return;
    try {
      await downloadXlsxBook(`Vendor statement ${sel.replace(/[\\/:*?"<>|]/g, "-")} ${stamp()}.xlsx`, [sheet("Statement", rows.map((r) => ({
        "Date": formatDate(r.date), "Particulars": r.text, "Invoice (+) ₹": r.invoice ?? "", "Paid (−) ₹": r.paid ?? "", "Balance due ₹": r.balance,
      })))]);
    } catch (e) { onError(errOf(e)); }
  };
  const tile = (l: string, val: string, cls = "", sub = "", ring = "") => (
    <div className={`bg-white rounded-xl shadow-sm p-3 sm:p-4 ${ring}`}><div className="text-xs text-gray-500">{l}</div><div className={`text-lg sm:text-2xl font-bold ${cls}`}>{val}</div>{sub && <div className="text-[11px] text-gray-500">{sub}</div>}</div>
  );
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        {tile("Total invoiced", inr(sum("invoiced")))}
        {tile("Paid against invoices", inr(sum("paid")), "text-green-700", sum("advancePaid") ? `+ ${inr(sum("advancePaid"))} paid as advance` : "")}
        {tile("Pending to vendors", inr(sum("pending")), "text-red-600", overdue ? `${overdue} invoice(s) overdue` : "", "ring-2 ring-red-100")}
        {tile("Of which already in a request", inr(sum("inRequest")), "text-amber-600", `${inr(sum("notRequested"))} not yet requested`)}
      </div>
      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-100 text-gray-600 text-xs uppercase"><tr><th className="px-3 py-2 text-left">Vendor</th><th className="px-3 py-2 text-right">Invoiced</th><th className="px-3 py-2 text-right">Paid</th>
            <th className="px-3 py-2 text-right">Pending</th><th className="px-3 py-2 text-right">In a request</th><th className="px-3 py-2 text-right">Not yet requested</th><th className="px-3 py-2 text-right">Advance paid</th><th className="px-3 py-2 text-right">Oldest unpaid</th></tr></thead>
          <tbody className="divide-y">
            {vs.map((x) => (
              <tr key={x.name} onClick={() => setSel(x.name)} className={`cursor-pointer hover:bg-blue-50 ${sel === x.name ? "bg-blue-50" : ""}`}>
                <td className="px-3 py-2"><b>{x.name}</b><div className="text-xs text-gray-500">{x.vendorType} · {x.invoices} invoice(s){x.overdue ? <span className="text-red-600"> · {x.overdue} overdue</span> : ""}</div></td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{num(x.invoiced)}</td><td className="px-3 py-2 text-right whitespace-nowrap text-green-700">{num(x.paid)}</td>
                <td className={`px-3 py-2 text-right whitespace-nowrap font-semibold ${x.pending > 0 ? "text-red-600" : "text-gray-400"}`}>{x.pending > 0 ? num(x.pending) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap text-amber-600">{x.inRequest ? num(x.inRequest) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{x.notRequested ? num(x.notRequested) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{x.advancePaid ? num(x.advancePaid) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">{x.oldestUnpaid ? `${daysBetween(x.oldestUnpaid, todayIso())} days` : "—"}</td>
              </tr>
            ))}
            {!vs.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-gray-400">No vendor invoices yet</td></tr>}
          </tbody>
        </table>
      </div>
      {sel && (
        <div className="bg-white rounded-xl shadow-sm p-4">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <h3 className="font-semibold mr-auto">📒 Vendor statement — {sel}{v?.vendorType ? ` (${v.vendorType})` : ""}</h3>
            <button onClick={() => void exportXlsx()} className="px-3 py-1.5 rounded-lg border text-sm">⬇ Excel</button>
            <button onClick={() => setSel("")} className="px-2 text-gray-500">✕</button>
          </div>
          {!rows ? <p className="text-sm text-gray-400">Loading…</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="bg-gray-100 text-gray-600 text-xs uppercase"><tr><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Particulars</th><th className="px-3 py-2 text-right">Invoice (+)</th><th className="px-3 py-2 text-right">Paid (−)</th><th className="px-3 py-2 text-right">Balance due</th></tr></thead>
              <tbody className="divide-y">
                {rows.map((r, i) => (
                  <tr key={i}><td className="px-3 py-2 whitespace-nowrap">{formatDate(r.date)}</td>
                    <td className="px-3 py-2">{r.requestId ? <button onClick={() => onOpenReq(r.requestId!)} className="text-left hover:underline">{r.text}</button> : r.text}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{r.invoice != null ? num(r.invoice) : ""}</td><td className="px-3 py-2 text-right whitespace-nowrap text-green-700">{r.paid != null ? num(r.paid) : ""}</td>
                    <td className={`px-3 py-2 text-right whitespace-nowrap font-semibold ${r.balance < 0 ? "text-blue-700" : ""}`}>{inr(r.balance)}</td></tr>
                ))}
                {!rows.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">Nothing yet</td></tr>}
              </tbody>
            </table></div>
          )}
          {v && v.inRequest > 0 && <p className="text-xs text-amber-700 mt-2">{inr(v.inRequest)} of the balance is already in payment request(s) waiting for approval / payment.</p>}
          <p className="text-xs text-gray-500 mt-1">Invoices add, payments subtract. A negative balance means more was paid (e.g. advance) than invoiced so far.</p>
        </div>
      )}
      {!sel && vs.length > 0 && <p className="text-xs text-gray-500">Click a vendor to see its statement.</p>}
    </section>
  );
}

/* ---------------------------------------------------------------- Raise a Request: pending to this vendor */

export function VendorPendingBox({ vendor, data, picked, setPicked, advance, setAdvance, amount, onAmount, onShowStatement }: {
  vendor: string; data: InvoiceData | null; picked: number[]; setPicked: (ids: number[]) => void; advance: boolean; setAdvance: (b: boolean) => void;
  amount: number; onAmount: (a: number) => void; onShowStatement?: () => void;
}) {
  if (!data) return null;
  const v = data.vendors.find((x) => x.name.toLowerCase() === vendor.toLowerCase());
  const open = data.invoices.filter((i) => !i.cancelled && i.vendorName.toLowerCase() === vendor.toLowerCase() && i.balance > 0.004)
    .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate));
  const freeTicked = open.filter((i) => picked.includes(i.id)).reduce((s, i) => s + i.free, 0);
  const toggle = (i: Invoice) => {
    const next = picked.includes(i.id) ? picked.filter((x) => x !== i.id) : [...picked, i.id];
    setPicked(next);
    if (next.length) setAdvance(false);
    onAmount(open.filter((x) => next.includes(x.id)).reduce((s, x) => s + x.free, 0));
  };
  const pending = v?.pending || 0;
  return (
    <div className="sm:col-span-2 rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <span className="text-xs font-medium text-blue-900">Balance {inr(pending)}:</span>
        {v ? <div className="text-xs text-gray-600 flex-1 min-w-[200px]">Invoiced <b>{inr(v.invoiced)}</b> · Paid <b className="text-green-700">{inr(v.paid)}</b> · Already in a request <b className="text-amber-600">{inr(v.inRequest)}</b> · Free to request <b>{inr(v.notRequested)}</b>{v.advancePaid ? <> · Advance paid <b>{inr(v.advancePaid)}</b></> : null}</div>
          : <div className="text-xs text-gray-600 flex-1">No invoices entered for this vendor yet (add them under 🧾 Vendor Invoices).</div>}
        {v && onShowStatement && <button type="button" onClick={onShowStatement} className="text-xs text-blue-700 underline">View vendor statement</button>}
      </div>
      {open.length > 0 && (
        <>
          <div className="text-xs font-medium text-blue-900 pt-1">Pay against invoice(s)</div>
          <div className="overflow-x-auto"><table className="w-full text-xs bg-white rounded-lg overflow-hidden">
            <thead className="bg-gray-100 text-gray-600"><tr><th className="p-2" /><th className="p-2 text-left">Invoice</th><th className="p-2 text-left">Date</th><th className="p-2 text-right">Amount</th><th className="p-2 text-right">Paid</th><th className="p-2 text-right">In a request</th><th className="p-2 text-right">Balance</th></tr></thead>
            <tbody className="divide-y">
              {open.map((i) => (
                <tr key={i.id} className={i.free <= 0.004 ? "text-gray-400" : ""}>
                  <td className="p-2"><input type="checkbox" checked={picked.includes(i.id)} disabled={i.free <= 0.004 && !picked.includes(i.id)} onChange={() => toggle(i)} title={i.free <= 0.004 ? "Already fully in a request" : ""} /></td>
                  <td className="p-2 font-semibold">{i.invoiceNo}{i.attachmentName && <FileLink path={`/finance-approvals/invoices/${i.id}/attachment`} name={i.attachmentName} className="ml-1" />}</td>
                  <td className="p-2 whitespace-nowrap">{formatDate(i.invoiceDate)}</td><td className="p-2 text-right">{num(i.amount)}</td><td className="p-2 text-right">{num(i.paid)}</td>
                  <td className="p-2 text-right text-amber-600">{i.inRequest ? num(i.inRequest) : "—"}</td><td className="p-2 text-right font-semibold text-red-600">{num(i.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      )}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={advance} onChange={(e) => { setAdvance(e.target.checked); if (e.target.checked) setPicked([]); }} /> Advance payment (no invoice yet)</label>
      {picked.length > 0 && amount > freeTicked + 0.004 && <div className="text-xs p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">⚠ Amount {inr(amount)} is more than what's left to request on the ticked invoice(s) ({inr(freeTicked)}). Lower it, or raise the extra as a separate advance.</div>}
      {picked.some((id) => (open.find((i) => i.id === id)?.inRequest || 0) > 0) && <div className="text-xs p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">Part of a ticked invoice is already in another request; only the remaining amount is filled in.</div>}
      {!picked.length && !advance && open.length > 0 && <div className="text-xs text-gray-600">Tick the invoice(s) this payment is for, or tick "Advance payment".</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- Vendors (vendor master) */

export interface VendorRow {
  id: number | null; name: string; vendorType: string | null; contactPerson?: string | null; phone?: string | null; email?: string | null;
  gstin?: string | null; address?: string | null; notes?: string | null; pan?: string | null; bankName?: string | null; bankAccount?: string | null; ifsc?: string | null;
  used: boolean;
}

/** + Add Vendor / edit a vendor's details. A name used only in older requests can be given details too (it then becomes a full vendor). */
export function VendorModal({ v, vendorTypes, full, presetType, onClose, onSaved }: {
  v: VendorRow | null; vendorTypes: string[]; full: boolean; presetType?: string; onClose: () => void; onSaved: (name: string, type: string) => Promise<void>;
}) {
  const [f, setF] = useState({
    name: v?.name || "", vendorType: v?.vendorType || presetType || "", contactPerson: v?.contactPerson || "", phone: v?.phone || "", email: v?.email || "",
    gstin: v?.gstin || "", pan: v?.pan || "", address: v?.address || "", bankName: v?.bankName || "", bankAccount: v?.bankAccount || "", ifsc: v?.ifsc || "", notes: v?.notes || "",
  });
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f, val: string) => setF((x) => ({ ...x, [k]: val }));
  const nameLocked = !!v?.id && v.used;
  const save = async () => {
    setErr("");
    if (!f.name.trim()) return setErr("Enter the vendor / company name");
    if (!f.vendorType.trim()) return setErr("Choose or type the vendor type");
    setSaving(true);
    try {
      const body = full ? f : { ...f, pan: undefined, bankName: undefined, bankAccount: undefined, ifsc: undefined };
      const r = (v?.id ? await api.put<{ name: string }>(`/finance-approvals/vendors/${v.id}`, body) : await api.post<{ name: string }>("/finance-approvals/vendors", body)).data;
      await onSaved(r.name, f.vendorType.trim());
    } catch (e) { setErr(errOf(e)); }
    setSaving(false);
  };
  const field = (k: keyof typeof f, label: string, props: Record<string, unknown> = {}, span = false) => (
    <label className={`space-y-1 ${span ? "col-span-2" : ""}`}><span className="text-xs text-gray-500">{label}</span>
      <input value={f[k]} onChange={(e) => set(k, e.target.value)} className={inp} {...props} /></label>
  );
  return (
    <div className="fixed inset-0 bg-black/40 z-[70] flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 sm:p-5 space-y-3 text-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center"><h2 className="text-lg font-bold">🏢 {v?.id ? "Edit vendor" : v ? "Add vendor details" : "Add Vendor"}</h2><button onClick={onClose} className="text-2xl leading-none px-2">&times;</button></div>
        <div className="grid grid-cols-2 gap-3">
          {field("name", "Vendor / company name *", { maxLength: 200, disabled: nameLocked || (!!v && !v.id), className: `${inp} disabled:bg-gray-100` }, true)}
          {nameLocked && <p className="col-span-2 -mt-2 text-[11px] text-gray-500">The name can't be changed: it is already used in requests / invoices.</p>}
          <label className="space-y-1"><span className="text-xs text-gray-500">Vendor type *</span>
            <input list="fin-vtypes-m" value={f.vendorType} onChange={(e) => set("vendorType", e.target.value)} maxLength={60} placeholder="choose or type" className={inp} />
            <datalist id="fin-vtypes-m">{vendorTypes.map((t) => <option key={t} value={t} />)}</datalist></label>
          {field("contactPerson", "Contact person", { maxLength: 120 })}
          {field("phone", "Phone", { maxLength: 30, inputMode: "tel" })}
          {field("email", "Email", { maxLength: 150, type: "email" })}
          {field("gstin", "GSTIN", { maxLength: 15, placeholder: "15 characters", className: `${inp} uppercase` })}
          {full && field("pan", "PAN", { maxLength: 10, placeholder: "ABCDE1234F", className: `${inp} uppercase` })}
          <label className="space-y-1 col-span-2"><span className="text-xs text-gray-500">Address</span><textarea rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} maxLength={2000} className={inp} /></label>
          {full && <>
            <div className="col-span-2 text-xs font-semibold text-gray-600 pt-1">Bank details (for payments) — seen only by partners, accounts and admin</div>
            {field("bankName", "Bank name", { maxLength: 120 })}
            {field("ifsc", "IFSC", { maxLength: 11, placeholder: "SBIN0001234", className: `${inp} uppercase` })}
            {field("bankAccount", "Account no.", { maxLength: 40, inputMode: "numeric" }, true)}
          </>}
          <label className="space-y-1 col-span-2"><span className="text-xs text-gray-500">Notes</span><textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={2000} className={inp} /></label>
        </div>
        {err && <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">{err}</div>}
        <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2"><button onClick={onClose} className="px-4 py-2.5 sm:py-2 rounded-lg border">Cancel</button>
          <button onClick={() => void save()} disabled={saving} className="px-4 py-2.5 sm:py-2 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-50">{saving ? "Saving…" : "Save vendor"}</button></div>
      </div>
    </div>
  );
}

export function VendorsTab({ rows, inv, vendorTypes, full, canEdit, onChanged, onShowStatement, onError, flash }: {
  rows: VendorRow[]; inv: InvoiceData | null; vendorTypes: string[]; full: boolean; canEdit: boolean;
  onChanged: () => Promise<void>; onShowStatement: (name: string) => void; onError: (e: string) => void; flash: (t: string) => void;
}) {
  const [q, setQ] = useState("");
  const [vt, setVt] = useState("");
  const [edit, setEdit] = useState<VendorRow | "new" | null>(null);
  const sumOf = (name: string) => inv?.vendors.find((x) => x.name.toLowerCase() === name.toLowerCase());
  const shown = rows.filter((v) => (!vt || v.vendorType === vt)
    && (!q || [v.name, v.vendorType, v.contactPerson, v.phone, v.gstin, v.email].join(" ").toLowerCase().includes(q.toLowerCase())));
  const exportXlsx = async () => {
    try {
      await downloadXlsxBook(`Vendors ${stamp()}.xlsx`, [sheet("Vendors", shown.map((v) => {
        const s = sumOf(v.name);
        return {
          "Vendor": v.name, "Type": v.vendorType || "", "Contact person": v.contactPerson || "", "Phone": v.phone || "", "Email": v.email || "", "GSTIN": v.gstin || "",
          ...(full ? { "PAN": v.pan || "", "Bank": v.bankName || "", "Account no.": v.bankAccount || "", "IFSC": v.ifsc || "" } : {}),
          "Address": v.address || "", "Invoiced (₹)": s?.invoiced ?? 0, "Paid (₹)": s?.paid ?? 0, "Pending (₹)": s?.pending ?? 0,
        };
      }))]);
    } catch (e) { onError(errOf(e)); }
  };
  return (
    <section className="space-y-3">
      <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap gap-2 items-center text-sm">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Name, contact, phone, GSTIN" className={`${sm} w-full sm:w-60`} />
        <select value={vt} onChange={(e) => setVt(e.target.value)} className={sm}><option value="">All vendor types</option>{[...new Set(rows.map((v) => v.vendorType).filter(Boolean) as string[])].sort().map((t) => <option key={t}>{t}</option>)}</select>
        <span className="text-xs text-gray-500">{shown.length} vendor(s)</span>
        <button onClick={() => void exportXlsx()} className="px-3 py-1.5 rounded-lg border sm:ml-auto">⬇ Excel</button>
        <button onClick={() => setEdit("new")} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">+ Add Vendor</button>
      </div>
      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-100 text-gray-600 text-xs uppercase"><tr><th className="px-3 py-2 text-left">Vendor</th><th className="px-3 py-2 text-left">Contact</th><th className="px-3 py-2 text-left">GSTIN</th>
            {full && <th className="px-3 py-2 text-left">Bank</th>}<th className="px-3 py-2 text-right">Invoiced</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">Pending</th><th /></tr></thead>
          <tbody className="divide-y">
            {shown.map((v) => { const s = sumOf(v.name); return (
              <tr key={v.name} className="align-top">
                <td className="px-3 py-2"><b>{v.name}</b><div className="text-xs text-gray-500">{v.vendorType || "—"}</div>
                  {!v.id && <span className={`${chip} bg-amber-100 text-amber-800 mt-1`}>details not added</span>}</td>
                <td className="px-3 py-2 text-xs">{v.contactPerson && <div className="font-medium text-sm">{v.contactPerson}</div>}{v.phone && <a href={`tel:${v.phone}`} className="text-blue-700 block">{v.phone}</a>}{v.email && <div className="break-all">{v.email}</div>}{!v.contactPerson && !v.phone && !v.email && <span className="text-gray-400">—</span>}</td>
                <td className="px-3 py-2 text-xs whitespace-nowrap">{v.gstin || <span className="text-gray-400">—</span>}</td>
                {full && <td className="px-3 py-2 text-xs">{v.bankAccount ? <>{v.bankName}<div className="whitespace-nowrap">{v.bankAccount}{v.ifsc ? ` · ${v.ifsc}` : ""}</div></> : <span className="text-gray-400">—</span>}</td>}
                <td className="px-3 py-2 text-right whitespace-nowrap">{s ? num(s.invoiced) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap text-green-700">{s ? num(s.paid) : "—"}</td>
                <td className={`px-3 py-2 text-right whitespace-nowrap font-semibold ${s && s.pending > 0 ? "text-red-600" : "text-gray-400"}`}>{s && s.pending > 0 ? num(s.pending) : "—"}</td>
                <td className="px-3 py-2 whitespace-nowrap text-right">
                  {s && <button onClick={() => onShowStatement(v.name)} title="Vendor statement" className="px-1">📒</button>}
                  {(canEdit || !v.id) && <button onClick={() => setEdit(v)} title={v.id ? "Edit" : "Add details"} className="px-1 text-gray-500 hover:text-blue-700">✎</button>}
                </td>
              </tr>); })}
            {!shown.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-gray-400">{rows.length ? "Nothing matches" : "No vendors yet. Add them with \"+ Add Vendor\"."}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">Vendors added here appear in Raise a Request and Add Invoice. Their Pending amount comes from their invoices.</p>
      {edit && <VendorModal v={edit === "new" ? null : edit} vendorTypes={vendorTypes} full={full} onClose={() => setEdit(null)}
        onSaved={async (name) => { setEdit(null); flash(`${name} saved`); await onChanged(); }} />}
    </section>
  );
}
