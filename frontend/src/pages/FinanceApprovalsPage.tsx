import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import api from "../services/api";
import { openFilePopup } from "../components/FilePopup";
import { formatDate, formatDateTime } from "../utils/date";
import { buildDeck, DeckViewer, downloadDeck, type Deck } from "./FinanceApprovalsDeck";
import { downloadXlsxBook, type SheetSpec } from "../utils/sheetjs";
import { openPrintList } from "../utils/printList";
import FinanceDataTransfer from "../components/FinanceDataTransfer";
import { BalanceStrip, InflowTab, InvoicesTab, ReportsTab, VendorBalancesTab, VendorModal, VendorPendingBox, VendorsTab, type InvoiceData, type ReceiptData, type VendorRow } from "./FinanceFlows";

/* ---------------------------------------------------------------- types */

export interface Approval { partnerUserId: number; partnerName: string; decision: string; remarks: string | null; actedAt: string | null }
export interface Payment {
  id: number; paidOn: string; amount: number; mode: string; reference: string; bankAccount: string | null;
  approvalsAtPayment: number; partnersAtPayment: number; recordedByName: string; recordedAt: string;
}
export interface Req {
  id: number; requestNo: string; projectName: string | null; toProjectName: string | null; type: string; typeNotes: string | null; paidTo: string; amount: number;
  vendorType?: string | null; billRemarks?: string | null;
  advance?: boolean; invoices?: { invoiceId: number; invoiceNo: string; invoiceDate: string; amount: number }[];
  paymentMode: string | null; neededBy: string | null; purpose: string; urgent: boolean;
  raisedByEmail: string; raisedByName: string; raisedAt: string; status: string;
  fullyApprovedAt: string | null; closedAt: string | null; attachmentName: string | null;
  cancelReason: string | null; cancelledByName: string | null;
  approvals: Approval[]; payments: Payment[]; paidAmount: number; balance: number;
  events?: { at: string; by: string; kind: string; text: string }[];
  whatsApp?: { name: string; status: "SENT" | "FAILED" | "NO_PHONE" | "OFF" | "PENDING"; error?: string }[];
}
export interface Member { id?: number; userId: number; displayName: string; role: "PARTNER" | "ACCOUNTS"; email?: string | null }
interface Me {
  admin: boolean; partnerUserId: number | null; accounts: boolean; seesAll: boolean; canPay: boolean; email: string;
  types: string[]; modes: string[]; members: Member[]; canManageTypes: boolean; vendorTypes?: string[]; vendors?: Vendor[];
}
interface Vendor { name: string; vendorType: string | null }
interface TypeRow { id: number; name: string; active: boolean; used: number; locked: boolean }
type Tab = "dash" | "mine" | "pay" | "all" | "log" | "reports" | "raise" | "setup" | "types" | "inv" | "bal" | "vendors";
/** Arcadia Financials: InFlow (money received), OutFlow (the payment requests) and Reports */
type Area = "in" | "out" | "ven" | "rep";
const VENDOR_TABS: Tab[] = ["vendors", "inv", "bal"];

/* ---------------------------------------------------------------- helpers */

const inr = (v: number) => "₹ " + Math.round(v).toLocaleString("en-IN");
const lakh = (v: number) => (v >= 1e7 ? (v / 1e7).toFixed(2) + " Cr" : v >= 1e5 ? (v / 1e5).toFixed(1) + " L" : inr(v));
const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : "");
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
const errOf = (e: any) => e?.response?.data?.error || e?.message || "Something went wrong";
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 3).toUpperCase();
/** One line per outcome of the WhatsApp sent to partners when a request is raised. */
const whatsAppSummary = (wa: Req["whatsApp"]) => {
  if (!wa || !wa.length) return "";
  if (wa.every((w) => w.status === "OFF")) return "WhatsApp is not set up on the server, so only emails went out.";
  const names = (st: string) => wa.filter((w) => w.status === st).map((w) => w.name).join(", ");
  return [
    names("SENT") && `✅ WhatsApp sent to ${names("SENT")}`,
    names("PENDING") && `⏳ WhatsApp still sending to ${names("PENDING")}`,
    names("NO_PHONE") && `⚠️ No phone number for ${names("NO_PHONE")}, so no WhatsApp`,
    names("FAILED") && `❌ WhatsApp failed for ${names("FAILED")}`,
  ].filter(Boolean).join("\n");
};
const mondayOf = (iso: string) => { const d = new Date(iso + "T00:00:00Z"); const wd = (d.getUTCDay() + 6) % 7; return addDays(iso, -wd); };

const STATUS_LABEL: Record<string, string> = { PENDING: "Pending", QUERY: "Query", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled", WITHDRAWN: "Withdrawn" };
const STATUS_CHIP: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800", QUERY: "bg-orange-100 text-orange-800", APPROVED: "bg-green-100 text-green-800",
  REJECTED: "bg-red-100 text-red-700", CANCELLED: "bg-gray-200 text-gray-600 line-through", WITHDRAWN: "bg-gray-200 text-gray-600",
};
const isOpen = (r: Req) => r.status === "PENDING" || r.status === "QUERY";
/** Cancelled (and older "withdrawn") requests stay on record but are left out of every total */
const isCancelled = (r: Req): boolean => r.status === "CANCELLED" || r.status === "WITHDRAWN";
/** The project the money is spent on; older requests had only one project field */
const toProj = (r: Req) => r.toProjectName || r.projectName || "";
const pendingWith = (r: Req) => (isOpen(r) ? r.approvals.filter((a) => a.decision === "PENDING" || a.decision === "QUERY") : []);
const approvedCount = (r: Req) => r.approvals.filter((a) => a.decision === "APPROVED").length;
/** Chip colour for "paid with n of total approvals" */
const nChip = (n: number, total: number) =>
  n >= total ? "bg-green-100 text-green-800" : n === total - 1 ? "bg-amber-100 text-amber-800" : n > 0 ? "bg-orange-100 text-orange-800" : "bg-red-100 text-red-700";
const chip = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap";
/** Form fields: 16px text on phones (stops iOS zooming in) and finger-sized */
const inp = "w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base sm:text-sm bg-white";
const typeText = (r: Req) => r.type + (r.typeNotes ? ` – ${r.typeNotes}` : "");

function Avatars({ r }: { r: Req }) {
  return (
    <span className="inline-flex">
      {r.approvals.map((a) => {
        const cls = a.decision === "APPROVED" ? "bg-green-600 text-white" : a.decision === "REJECTED" ? "bg-red-600 text-white"
          : a.decision === "QUERY" ? "bg-orange-400 text-white" : "bg-gray-200 text-gray-500";
        const mark = a.decision === "APPROVED" ? "✓" : a.decision === "REJECTED" ? "✕" : a.decision === "QUERY" ? "?" : "";
        const tip = `${a.partnerName}: ${a.decision === "PENDING" ? "pending" : a.decision.toLowerCase()}${a.actedAt ? " " + formatDateTime(a.actedAt) : ""}`;
        return <span key={a.partnerUserId} title={tip} className={`-ml-1 first:ml-0 inline-flex items-center justify-center min-w-[32px] h-[26px] px-1 rounded-full text-[10px] font-bold border-2 border-white ${cls}`}>{initials(a.partnerName)}{mark}</span>;
      })}
    </span>
  );
}

/** Payment state for sorting: 0 not paid, 1 part paid, 2 fully paid; rejected and cancelled go to the end either way */
function payGroup(r: Req): number {
  if (isCancelled(r) || r.status === "REJECTED") return 3;
  return !r.payments.length ? 0 : r.balance > 0.004 ? 1 : 2;
}

function PayCell({ r }: { r: Req }) {
  if (isCancelled(r)) return <span className="text-xs text-gray-400">—</span>;
  if (r.status === "REJECTED") {
    return r.payments.length ? <span className={`${chip} bg-gray-800 text-white`}>🚫 Stop · {inr(r.paidAmount)} paid before reject</span>
      : <span className={`${chip} bg-gray-800 text-white`}>🚫 Do not pay</span>;
  }
  if (!r.payments.length) return <span className={`${chip} bg-blue-50 text-blue-700`}>Not paid</span>;
  const minP = r.payments.reduce((m, p) => (p.approvalsAtPayment < m.approvalsAtPayment ? p : m), r.payments[0]);
  return (
    <div>
      {r.balance > 0.004
        ? <><span className={`${chip} bg-indigo-100 text-indigo-800`}>Part paid {inr(r.paidAmount)}</span><div className="text-[11px] text-gray-500 mt-0.5">balance {inr(r.balance)}</div></>
        : <span className={`${chip} bg-blue-100 text-blue-800`}>Paid {formatDate(r.payments[r.payments.length - 1].paidOn).slice(0, 5)}{r.payments.length > 1 ? ` · ${r.payments.length} parts` : ""}</span>}
      <div className="mt-0.5"><span className={`${chip} ${nChip(minP.approvalsAtPayment, minP.partnersAtPayment)}`}>with {minP.approvalsAtPayment} of {minP.partnersAtPayment}</span></div>
    </div>
  );
}

/* ---------------------------------------------------------------- page */

export default function FinanceApprovalsPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [reqs, setReqs] = useState<Req[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [tab, setTab] = useState<Tab>("dash");
  const [detail, setDetail] = useState<Req | null>(null);
  const [payFor, setPayFor] = useState<Req | null>(null);
  const [showDeck, setShowDeck] = useState(false);
  const [area, setArea] = useState<Area>("out");
  const [rcpt, setRcpt] = useState<ReceiptData | null>(null);
  const [inv, setInv] = useState<InvoiceData | null>(null);
  const [addReceipt, setAddReceipt] = useState(false);
  const [stmtVendor, setStmtVendor] = useState("");
  const [projects, setProjects] = useState<string[]>([]);
  const [vendorRows, setVendorRows] = useState<VendorRow[]>([]);

  const toastTimer = useRef(0);
  const flash = (t: string, ms = 3000) => {
    window.clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = window.setTimeout(() => setToast(""), ms);
  };

  const load = useCallback(async () => {
    try {
      const [m, l, iv] = await Promise.all([api.get<Me>("/finance-approvals/me"), api.get<Req[]>("/finance-approvals"), api.get<InvoiceData>("/finance-approvals/invoices")]);
      setMe(m.data); setReqs(l.data); setInv(iv.data); setError("");
      setVendorRows((await api.get<VendorRow[]>("/finance-approvals/vendors")).data);
      if (m.data.seesAll) setRcpt((await api.get<ReceiptData>("/finance-approvals/receipts")).data);
    } catch (e) { setError(errOf(e)); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.get<{ id: number; name: string }[]>("/projects/active").then((r) => setProjects(r.data.map((p) => p.name))).catch(() => {}); }, []);
  const raise = () => { setArea("out"); setTab("raise"); };
  // vendor pages live under their own 🏢 Vendors area; jumping to one (e.g. a vendor statement) switches the area too
  const goTab = (t: Tab) => { if (VENDOR_TABS.includes(t)) setArea("ven"); setTab(t); };
  const pickArea = (k: Area) => {
    setArea(k);
    if (k === "ven") setTab((t) => (VENDOR_TABS.includes(t) ? t : "vendors"));
    else setTab((t) => (t === "raise" || VENDOR_TABS.includes(t) ? homeTab : t));
  };
  // the sub-tab Finance OutFlow opens on (never straight into Raise a Request)
  const homeTab: Tab = !me?.seesAll ? "all" : me.partnerUserId != null ? "mine" : me.accounts ? "pay" : "dash";

  const openDetail = async (id: number) => {
    try { setDetail((await api.get<Req>(`/finance-approvals/${id}`)).data); } catch (e) { setError(errOf(e)); }
  };
  const refreshAfter = async (r?: Req) => { await load(); if (r && detail && detail.id === r.id) setDetail(r); };

  const partners = useMemo(() => (me?.members || []).filter((m) => m.role === "PARTNER"), [me]);
  const myPartnerId = me?.partnerUserId ?? null;
  const waitingForMe = useMemo(() => (myPartnerId == null ? [] : reqs.filter((r) => pendingWith(r).some((a) => a.partnerUserId === myPartnerId))), [reqs, myPartnerId]);
  const toPay = useMemo(() => reqs.filter((r) => !isCancelled(r) && r.status !== "REJECTED" && r.balance > 0.004), [reqs]);

  // Partners land on their own queue, accounts on payments, everyone else on the list
  useEffect(() => {
    if (!me) return;
    setTab((t) => (t !== "dash" ? t : !me.seesAll ? "all" : me.partnerUserId != null ? "mine" : me.accounts ? "pay" : "dash"));
  }, [me]);

  if (loading) return <div className="p-6 text-sm text-gray-500">Loading…</div>;
  if (!me) return <div className="p-6 text-sm text-red-600">{error || "Could not load the page"}</div>;

  const tabs: [Tab, string, number | null][] = [
    ...(me.seesAll ? [["dash", "📊 Dashboard", null] as [Tab, string, number | null]] : []),
    ...(myPartnerId != null ? [["mine", "🕒 Waiting for me", waitingForMe.length] as [Tab, string, number | null]] : []),
    ...(me.seesAll ? [["pay", "💰 Payments", toPay.length] as [Tab, string, number | null]] : []),
    ["all", me.seesAll ? "📋 All Requests" : "📋 My Requests", null],
    ...(me.seesAll ? [["log", "📚 Approved Log", null], ["reports", "📅 Weekly / Monthly", null]] as [Tab, string, number | null][] : []),
    ["vendors", "📇 Vendor List", null], ["inv", "🧾 Vendor Invoices", null], ["bal", "📒 Vendor Balances", null],
    ...(me.canManageTypes ? [["types", "🏷 Types", null] as [Tab, string, number | null]] : []),
    ...(me.admin ? [["setup", "⚙ Approvers", null] as [Tab, string, number | null]] : []),
  ];

  // with the area bar (seesAll) vendor pages show only under 🏢 Vendors; without it everything stays in one row
  const shownTabs = !me.seesAll ? tabs : tabs.filter(([k]) => (area === "ven") === VENDOR_TABS.includes(k));

  return (
    <div className="space-y-3 sm:space-y-4 max-w-7xl pb-24 sm:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg sm:text-2xl font-bold text-gray-800 mr-auto leading-tight">🏦 Arcadia Financials</h1>
        {me.seesAll && <button onClick={() => setShowDeck(true)} className="px-3 sm:px-4 py-2 text-sm font-semibold rounded-lg border border-blue-600 text-blue-700 hover:bg-blue-50">📽 Presentation</button>}
        {area === "out" && <button onClick={raise} className="hidden sm:inline-block px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700">+ Raise Request</button>}
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm flex justify-between gap-2"><span>{error}</span><button onClick={() => setError("")}>&times;</button></div>}
      {partners.length === 0 && (
        <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-sm">
          No partners are set up yet, so requests can't be raised. {me.admin ? "Add them under ⚙ Approvers." : "Please ask the admin to set them up."}
        </div>
      )}

      {me.seesAll && rcpt && <BalanceStrip reqs={reqs} receipts={rcpt.receipts} />}
      {me.seesAll && (
        <div className="-mx-3 px-3 sm:mx-0 sm:px-0 overflow-x-auto [scrollbar-width:none]">
          <div className="flex gap-1 bg-white rounded-xl p-1 shadow-sm w-max">
            {([["in", "⬇ Finance InFlow", null], ["out", "⬆ Finance OutFlow", waitingForMe.length || null], ["ven", "🏢 Vendors", null], ["rep", "📊 Reports", null]] as [Area, string, number | null][]).map(([k, l, n]) => (
              <button key={k} onClick={() => pickArea(k)} className={`px-4 py-2 text-sm font-semibold rounded-lg whitespace-nowrap ${area === k ? "bg-blue-600 text-white" : "text-gray-700 hover:bg-gray-100"}`}>
                {l}{n ? <span className={`ml-1.5 ${chip} ${area === k ? "bg-white/25 text-white" : "bg-red-100 text-red-700"}`}>{n}</span> : null}</button>
            ))}
          </div>
        </div>
      )}
      {area === "in" && me.admin && <FinanceDataTransfer onImported={load} />}
      {area === "in" && me.seesAll && rcpt && <InflowTab data={rcpt} reqs={reqs} admin={me.admin} addOpen={addReceipt} setAddOpen={setAddReceipt} onChanged={load} onError={setError} flash={flash} />}
      {area === "rep" && me.seesAll && rcpt && <ReportsTab reqs={reqs} receipts={rcpt.receipts} inv={inv} onError={setError} />}

      {(area === "out" || area === "ven") && <>
      <div className="-mx-3 px-3 sm:mx-0 sm:px-0 overflow-x-auto [scrollbar-width:none]">
      <div className="flex gap-1 bg-white rounded-xl p-1 shadow-sm w-max">
        {shownTabs.map(([k, l, n]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 sm:py-1.5 text-sm rounded-lg whitespace-nowrap ${tab === k ? "bg-gray-800 text-white" : "text-gray-700 hover:bg-gray-100"}`}>
            {l}{n != null && n > 0 && <span className={`ml-1.5 ${chip} ${tab === k ? "bg-white/25 text-white" : k === "mine" ? "bg-red-100 text-red-700" : "bg-blue-100 text-blue-700"}`}>{n}</span>}
          </button>
        ))}
      </div>
      </div>

      {tab === "dash" && me.seesAll && <Dashboard reqs={reqs} partners={partners} onOpen={openDetail} />}
      {(tab === "all" || tab === "mine") && (
        <RequestList key={tab} reqs={tab === "mine" ? waitingForMe : reqs} me={me} partners={partners} mine={tab === "mine"}
          onOpen={openDetail} onDone={async (msg) => { flash(msg); await load(); }} onError={setError} />
      )}
      {tab === "pay" && me.seesAll && <PaymentsTab reqs={toPay} rejected={reqs.filter((r) => r.status === "REJECTED" && r.balance > 0.004)} canPay={me.canPay} onOpen={openDetail} onPay={setPayFor} />}
      {tab === "log" && me.seesAll && <ApprovedLog reqs={reqs.filter((r) => r.status === "APPROVED")} onOpen={openDetail} />}
      {tab === "reports" && me.seesAll && <Reports reqs={reqs} partners={partners} />}
      {tab === "raise" && <RaiseForm me={me} inv={inv} onShowStatement={(v) => { setStmtVendor(v); goTab("bal"); }} onCancel={() => setTab("all")} onError={setError} onTypesChanged={load}
        onCreated={async (r) => {
          const wa = whatsAppSummary(r.whatsApp);
          flash(`${r.requestNo} sent to all partners for approval` + (wa ? "\n" + wa : ""), wa ? 12000 : 3000);
          await load(); setTab("all"); setDetail(r);
        }} />}
      {showDeck && me.seesAll && <DeckDialog reqs={reqs} partners={partners} onClose={() => setShowDeck(false)} onError={setError} />}
      {tab === "types" && me.canManageTypes && <TypesSetup onChanged={load} onError={setError} />}
      {tab === "setup" && me.admin && <MembersSetup me={me} onSaved={async () => { flash("Approvers saved"); await load(); }} onError={setError} />}
      {tab === "vendors" && <VendorsTab rows={vendorRows} inv={inv} vendorTypes={me.vendorTypes || []} full={me.seesAll} canEdit={me.seesAll}
        onChanged={load} onShowStatement={(v) => { setStmtVendor(v); goTab("bal"); }} onError={setError} flash={flash} />}
      {tab === "inv" && inv && <InvoicesTab data={inv} vendorTypes={me.vendorTypes || []} vendors={me.vendors || []} canEdit={me.seesAll} full={me.seesAll} projects={projects}
        onChanged={load} onOpenReq={openDetail} onError={setError} flash={flash} />}
      {tab === "bal" && inv && <VendorBalancesTab key={stmtVendor} data={inv} start={stmtVendor} onOpenReq={openDetail} onError={setError} />}
      </>}

      {detail && (
        <DetailModal r={detail} me={me} onClose={() => setDetail(null)} onPay={() => setPayFor(detail)} onError={setError}
          onChanged={async (r, msg) => { if (msg) flash(msg); setDetail(r); await refreshAfter(r); }} />
      )}
      {payFor && (
        <PayModal r={payFor} me={me} onClose={() => setPayFor(null)}
          onSaved={async (r) => { setPayFor(null); flash("Payment recorded"); if (detail?.id === r.id) setDetail(r); await load(); }} />
      )}
      {area === "out" && tab !== "raise" && (
        <button onClick={raise} className="sm:hidden fixed bottom-5 right-4 z-40 px-5 py-3.5 rounded-full bg-blue-600 text-white font-semibold shadow-lg active:scale-95">+ Raise</button>
      )}
      {toast && <div onClick={() => setToast("")} title="Tap to close"
        className="fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] sm:w-auto sm:max-w-lg bg-gray-900 text-white text-sm px-4 py-2.5 rounded-lg shadow-lg z-[70] whitespace-pre-line leading-relaxed cursor-pointer">{toast}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- dashboard */

function Dashboard({ reqs, partners, onOpen }: { reqs: Req[]; partners: Member[]; onOpen: (id: number) => void }) {
  const [period, setPeriod] = useState<"week" | "month" | "year" | "all">("all");
  const [project, setProject] = useState("");
  const today = todayIso();
  const from = period === "week" ? mondayOf(today) : period === "month" ? today.slice(0, 8) + "01" : period === "year" ? today.slice(0, 5) + "01-01" : "0000";
  const projects = [...new Set(reqs.map(toProj).filter(Boolean))].sort();
  const scoped = reqs.filter((r) => !isCancelled(r) && (!project || toProj(r) === project));
  const cancelled = reqs.filter((r) => isCancelled(r) && (!project || toProj(r) === project) && day(r.raisedAt) >= from);
  const inPeriod = scoped.filter((r) => day(r.raisedAt) >= from);
  const sum = (rs: Req[]) => rs.reduce((s, r) => s + r.amount, 0);
  const approved = inPeriod.filter((r) => r.status === "APPROVED");
  const pending = scoped.filter(isOpen);
  const old = pending.filter((r) => daysBetween(day(r.raisedAt), today) >= 3);
  const rejected = inPeriod.filter((r) => r.status === "REJECTED");
  const pays = scoped.flatMap((r) => r.payments.map((p) => ({ p, r }))).filter(({ p }) => p.paidOn >= from);
  const early = pays.filter(({ p }) => p.approvalsAtPayment < p.partnersAtPayment);
  const nowFull = new Set(early.filter(({ r }) => r.status === "APPROVED").map(({ r }) => r.id)).size;
  const total = Math.max(partners.length, ...pays.map(({ p }) => p.partnersAtPayment), 1);
  const groups = Array.from({ length: total + 1 }, (_, i) => total - i).map((n) => {
    const g = pays.filter(({ p }) => p.approvalsAtPayment === n);
    return { n, count: g.length, amt: g.reduce((s, { p }) => s + p.amount, 0) };
  });
  const rejPaid = pays.filter(({ r }) => r.status === "REJECTED");
  const maxG = Math.max(1, ...groups.map((g) => g.count));
  const approvedTimes = approved.filter((r) => r.fullyApprovedAt).map((r) => (Date.parse(r.fullyApprovedAt!) - Date.parse(r.raisedAt)) / 36e5);
  const avgH = approvedTimes.length ? approvedTimes.reduce((a, b) => a + b, 0) / approvedTimes.length : null;
  const hrs = (h: number) => (h < 24 ? `${Math.max(1, Math.round(h))} h` : `${(h / 24).toFixed(1)} days`);
  const byPartner = partners.map((p) => {
    const rs = pending.filter((r) => pendingWith(r).some((a) => a.partnerUserId === p.userId));
    return { name: p.displayName, count: rs.length, amt: sum(rs) };
  });
  const maxP = Math.max(1, ...byPartner.map((b) => b.count));
  const types = [...new Set(inPeriod.map((r) => r.type))].map((t) => ({ t, amt: sum(inPeriod.filter((r) => r.type === t)) })).sort((a, b) => b.amt - a.amt);
  const byProj = [...new Set(inPeriod.map(toProj))].map((t) => ({ t: t || "(not set)", amt: sum(inPeriod.filter((r) => toProj(r) === t)) })).sort((a, b) => b.amt - a.amt);
  const maxPj = Math.max(1, ...byProj.map((t) => t.amt));
  const maxT = Math.max(1, ...types.map((t) => t.amt));
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(mondayOf(today), -7 * (7 - i)));
  const wk = weeks.map((w) => {
    const end = addDays(w, 7);
    return {
      w, raised: sum(scoped.filter((r) => day(r.raisedAt) >= w && day(r.raisedAt) < end)),
      paid: scoped.flatMap((r) => r.payments).filter((p) => p.paidOn >= w && p.paidOn < end).reduce((s, p) => s + p.amount, 0),
    };
  });
  const maxW = Math.max(1, ...wk.map((x) => Math.max(x.raised, x.paid)));
  const oldest = [...pending].sort((a, b) => a.raisedAt.localeCompare(b.raisedAt)).slice(0, 6);

  const tile = (label: string, value: string | number, sub: string, cls = "", ring = "") => (
    <div className={`bg-white rounded-xl p-4 shadow-sm ${ring}`}><div className="text-xs text-gray-500">{label}</div><div className={`text-2xl font-bold ${cls}`}>{value}</div><div className="text-xs text-gray-500">{sub}</div></div>
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-500">Period</span>
        <div className="flex bg-white rounded-lg border overflow-hidden">
          {([["week", "This week"], ["month", "This month"], ["year", "This year"], ["all", "All time"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setPeriod(k)} className={`px-3 py-1 ${period === k ? "bg-blue-50 text-blue-700 font-semibold" : ""}`}>{l}</button>
          ))}
        </div>
        {projects.length > 1 && (
          <select value={project} onChange={(e) => setProject(e.target.value)} className="border rounded-lg px-2 py-1 bg-white">
            <option value="">To project: all</option>{projects.map((p) => <option key={p}>{p}</option>)}
          </select>
        )}
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-7 gap-3">
        {tile(`Raised${period === "all" ? "" : period === "week" ? " this week" : period === "month" ? " this month" : " this year"}`, inPeriod.length, inr(sum(inPeriod)))}
        {tile(`Fully approved (${total}/${total})`, approved.length, inr(sum(approved)), "text-green-700")}
        {tile("Pending approval (now)", pending.length, `${inr(sum(pending))}${old.length ? ` · ${old.length} older than 3 days` : ""}`, "text-amber-600", "ring-2 ring-amber-300")}
        {tile("Rejected · do not pay", rejected.length, `${inr(sum(rejected))} (${rejPaid.length} paid)`, "text-red-600")}
        {tile("Paid", new Set(pays.map(({ r }) => r.id)).size, inr(pays.reduce((s, { p }) => s + p.amount, 0)), "text-blue-700")}
        {tile(`Paid before ${total}/${total} approval`, early.length, `${inr(early.reduce((s, { p }) => s + p.amount, 0))}${nowFull ? ` · ${nowFull} now fully approved` : ""}`, "text-red-600", early.length ? "ring-2 ring-red-200" : "")}
        {tile("Cancelled", cancelled.length, `${inr(sum(cancelled))} · not counted`, "text-gray-500")}
      </div>
      <p className="text-xs text-gray-500 -mt-2">Cancelled requests are left out of every other number on this page.</p>

      <div className="grid lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <h3 className="font-semibold mb-3">Paid vs approvals at time of payment</h3>
          <div className="space-y-3 text-sm">
            {groups.map((g) => (
              <div key={g.n}>
                <div className="flex justify-between"><span className={`${chip} ${nChip(g.n, total)}`}>{g.n === 0 ? "0 approvals" : `${g.n} of ${total} approvals`} ({g.count})</span><b>{lakh(g.amt)}</b></div>
                <div className="h-2 bg-gray-100 rounded mt-1"><div className={`h-2 rounded ${g.n >= total ? "bg-green-600" : g.n === total - 1 ? "bg-amber-400" : g.n > 0 ? "bg-orange-400" : "bg-red-500"}`} style={{ width: `${(g.count / maxG) * 100}%` }} /></div>
              </div>
            ))}
            <div className="flex justify-between border-t pt-2"><span className={`${chip} bg-gray-800 text-white`}>Rejected but paid ({rejPaid.length})</span><b className={rejPaid.length ? "text-red-600" : "text-green-700"}>{rejPaid.length ? lakh(rejPaid.reduce((s, { p }) => s + p.amount, 0)) : "✓"}</b></div>
          </div>
          <p className="text-xs text-gray-500 mt-3">Counts the approvals in place on the day the money was paid. Payments in the selected period.</p>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <h3 className="font-semibold mb-3">Pending with whom (now)</h3>
          <div className="space-y-3 text-sm">
            {byPartner.map((b) => (
              <div key={b.name}><div className="flex justify-between"><span>{b.name} ({b.count})</span><b>{lakh(b.amt)}</b></div>
                <div className="h-2 bg-gray-100 rounded"><div className="h-2 bg-amber-400 rounded" style={{ width: `${(b.count / maxP) * 100}%` }} /></div></div>
            ))}
          </div>
          <p className="text-xs text-gray-500 mt-3">A request shows under every partner who hasn't approved it yet.{avgH != null && <> Average time to full approval in this period: <b>{hrs(avgH)}</b>.</>}</p>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <h3 className="font-semibold mb-3">Last 8 weeks: raised vs paid</h3>
          <div className="flex items-end gap-2 h-36">
            {wk.map((x) => (
              <div key={x.w} className="flex-1 flex flex-col items-center gap-1" title={`Week of ${formatDate(x.w)}: raised ${inr(x.raised)}, paid ${inr(x.paid)}`}>
                <div className="w-full flex items-end gap-0.5 h-28">
                  <div className="flex-1 bg-blue-300 rounded-t" style={{ height: `${(x.raised / maxW) * 100}%` }} />
                  <div className="flex-1 bg-green-600 rounded-t" style={{ height: `${(x.paid / maxW) * 100}%` }} />
                </div>
                <span className="text-[10px] text-gray-500">{formatDate(x.w).slice(0, 5)}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-3 text-xs text-gray-500 mt-2"><span><span className="inline-block w-2.5 h-2.5 bg-blue-300 rounded-sm" /> Raised</span><span><span className="inline-block w-2.5 h-2.5 bg-green-600 rounded-sm" /> Paid</span></div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <h3 className="font-semibold mb-2">Oldest pending approval</h3>
          {oldest.length ? (
            <table className="w-full text-sm"><tbody>
              {oldest.map((r) => (
                <tr key={r.id} className="border-t cursor-pointer hover:bg-blue-50/40" onClick={() => onOpen(r.id)}>
                  <td className="py-2 font-semibold whitespace-nowrap">{r.requestNo}</td><td className="px-2">{r.paidTo}</td>
                  <td className="text-right whitespace-nowrap">{inr(r.amount)}</td><td className="pl-3"><Avatars r={r} /></td>
                  <td className="text-xs text-gray-500 whitespace-nowrap pl-2">{daysBetween(day(r.raisedAt), today)} days</td>
                </tr>
              ))}
            </tbody></table>
          ) : <p className="text-sm text-gray-400">Nothing pending 🎉</p>}
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm">
          <h3 className="font-semibold mb-3">By type (raised in period)</h3>
          <div className="space-y-2 text-sm">
            {types.length ? types.map((t) => (
              <div key={t.t}><div className="flex justify-between"><span>{t.t}</span><b>{lakh(t.amt)}</b></div>
                <div className="h-2 bg-gray-100 rounded"><div className="h-2 bg-blue-500 rounded" style={{ width: `${(t.amt / maxT) * 100}%` }} /></div></div>
            )) : <p className="text-gray-400">No requests in this period</p>}
          </div>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm lg:col-span-2">
          <h3 className="font-semibold mb-3">By project the money is spent on (raised in period)</h3>
          <div className="space-y-2 text-sm">
            {byProj.length ? byProj.map((t) => (
              <div key={t.t}><div className="flex justify-between"><span>{t.t}</span><b>{lakh(t.amt)}</b></div>
                <div className="h-2 bg-gray-100 rounded"><div className="h-2 bg-teal-500 rounded" style={{ width: `${(t.amt / maxPj) * 100}%` }} /></div></div>
            )) : <p className="text-gray-400">No requests in this period</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- request list */

function requestRows(rs: Req[]) {
  return rs.map((r) => ({
    "Request": r.requestNo, "Raised on": formatDate(r.raisedAt), "Raised by": r.raisedByName, "From project": r.projectName || "", "To project": toProj(r),
    "Payment type": r.type, "Other – reason": r.typeNotes || "", "Vendor type": r.vendorType || "", "Vendor / company": r.paidTo, "No bill – remarks": r.billRemarks || "", "Against invoice(s)": (r.invoices || []).map((i) => i.invoiceNo).join(", ") || (r.advance ? "Advance" : ""), "Purpose": r.purpose, "Amount (₹)": r.amount, "Urgent": r.urgent ? "Yes" : "",
    "Needed by": formatDate(r.neededBy), "Approval": STATUS_LABEL[r.status] || r.status,
    ...Object.fromEntries(r.approvals.map((a) => [a.partnerName, a.decision === "PENDING" ? "Pending" : `${STATUS_LABEL[a.decision] || a.decision} ${formatDateTime(a.actedAt)}`])),
    "Pending with": pendingWith(r).map((a) => a.partnerName).join(", "),
    "Fully approved on": formatDateTime(r.fullyApprovedAt),
    "Paid (₹)": r.paidAmount, "Balance (₹)": isCancelled(r) ? 0 : r.balance,
    "Payments": r.payments.map((p) => `${formatDate(p.paidOn)} ${inr(p.amount)} ${p.reference} (${p.approvalsAtPayment} of ${p.partnersAtPayment})`).join("; "),
    "Least approvals when paid": r.payments.length ? Math.min(...r.payments.map((p) => p.approvalsAtPayment)) : "",
    "Cancelled": isCancelled(r) ? `${r.cancelledByName || ""}${r.cancelReason ? ": " + r.cancelReason : ""}` : "",
  }));
}

/** The payment column in words, for the printed list */
function payLines(r: Req): string[] {
  if (isCancelled(r)) return ["—"];
  if (r.status === "REJECTED") return r.payments.length ? ["Stop", `${inr(r.paidAmount)} paid before reject`] : ["Do not pay"];
  if (!r.payments.length) return ["Not paid"];
  return r.balance > 0.004 ? [`Part paid ${inr(r.paidAmount)}`, `balance ${inr(r.balance)}`]
    : [`Paid ${formatDate(r.payments[r.payments.length - 1].paidOn)}`, r.payments.length > 1 ? `in ${r.payments.length} parts` : ""];
}

function toSheet(name: string, rows: Record<string, unknown>[]): SheetSpec {
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return { name, rows: [headers, ...rows.map((r) => headers.map((h) => (r[h] as string | number | null) ?? ""))] };
}

/* ---------------------------------------------------------------- date period filter */

type PeriodMode = "" | "today" | "yesterday" | "thisWeek" | "lastWeek" | "thisMonth" | "lastMonth" | "day" | "week" | "range";
interface Period { mode: PeriodMode; a: string; b: string }
const NO_PERIOD: Period = { mode: "", a: "", b: "" };
const monthStart = (iso: string) => iso.slice(0, 8) + "01";
const monthEnd = (iso: string) => { const d = new Date(iso.slice(0, 8) + "01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

/** [from, to] (yyyy-mm-dd, inclusive, "" = open) for a period; weeks run Monday to Sunday */
function periodRange(p: Period): [string, string] {
  const t = todayIso();
  switch (p.mode) {
    case "today": return [t, t];
    case "yesterday": return [addDays(t, -1), addDays(t, -1)];
    case "thisWeek": return [mondayOf(t), addDays(mondayOf(t), 6)];
    case "lastWeek": return [addDays(mondayOf(t), -7), addDays(mondayOf(t), -1)];
    case "thisMonth": return [monthStart(t), monthEnd(t)];
    case "lastMonth": { const lm = addDays(monthStart(t), -1); return [monthStart(lm), lm]; }
    case "day": return p.a ? [p.a, p.a] : ["", ""];
    case "week": return p.a ? [mondayOf(p.a), addDays(mondayOf(p.a), 6)] : ["", ""];
    case "range": return [p.a, p.b];
    default: return ["", ""];
  }
}

function PeriodFilter({ value, onChange, label = "Date" }: { value: Period; onChange: (p: Period) => void; label?: string }) {
  const [from, to] = periodRange(value);
  const shown = from && to ? (from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`) : "";
  const preset = !["", "day", "week", "range"].includes(value.mode);
  return (
    <div className="col-span-2 flex flex-wrap items-center gap-2">
      <select value={value.mode} onChange={(e) => onChange({ mode: e.target.value as PeriodMode, a: value.a || todayIso(), b: value.b })} className={`${inp} sm:w-auto`}>
        <option value="">{label}: all dates</option>
        <option value="today">Today</option><option value="yesterday">Yesterday</option>
        <option value="thisWeek">This week</option><option value="lastWeek">Last week</option>
        <option value="thisMonth">This month</option><option value="lastMonth">Last month</option>
        <option value="day">A date…</option><option value="week">A week…</option><option value="range">Between dates…</option>
      </select>
      {(value.mode === "day" || value.mode === "week") && (
        <label className="text-xs text-gray-500 flex items-center gap-1">{value.mode === "week" ? "Any day in the week" : "Date"}
          <input type="date" value={value.a} onChange={(e) => onChange({ ...value, a: e.target.value })} className={`${inp} w-auto sm:py-1.5`} /></label>
      )}
      {value.mode === "range" && (
        <>
          <label className="text-xs text-gray-500 flex items-center gap-1">From <input type="date" value={value.a} max={value.b || undefined} onChange={(e) => onChange({ ...value, a: e.target.value })} className={`${inp} w-auto sm:py-1.5`} /></label>
          <label className="text-xs text-gray-500 flex items-center gap-1">To <input type="date" value={value.b} min={value.a || undefined} onChange={(e) => onChange({ ...value, b: e.target.value })} className={`${inp} w-auto sm:py-1.5`} /></label>
        </>
      )}
      {(preset || value.mode === "week") && shown && <span className="text-xs text-gray-500 whitespace-nowrap">{shown}</span>}
    </div>
  );
}

const PERIOD_NAME: Record<PeriodMode, string> = {
  "": "All dates", today: "Today", yesterday: "Yesterday", thisWeek: "This week", lastWeek: "Last week",
  thisMonth: "This month", lastMonth: "Last month", day: "", week: "Week", range: "",
};
function periodLabel(p: Period): string {
  const [from, to] = periodRange(p);
  if (!from && !to) return "All dates";
  const dates = from === to ? formatDate(from) : `${from ? formatDate(from) : "start"} – ${to ? formatDate(to) : "today"}`;
  return PERIOD_NAME[p.mode] ? `${PERIOD_NAME[p.mode]} (${dates})` : dates;
}

/** Choose a period, then view the slides on screen or download them as PowerPoint */
function DeckDialog({ reqs, partners, onClose, onError }: { reqs: Req[]; partners: Member[]; onClose: () => void; onError: (e: string) => void }) {
  const [period, setPeriod] = useState<Period>({ mode: "thisMonth", a: "", b: "" });
  const [viewing, setViewing] = useState<Deck | null>(null);
  const [downloading, setDownloading] = useState(false);
  const make = () => { const [from, to] = periodRange(period); return buildDeck(reqs, partners, from, to, periodLabel(period)); };
  const download = async (deck: Deck) => {
    setDownloading(true);
    try { await downloadDeck(deck); }
    catch (e) { onError(`Could not create the PowerPoint: ${errOf(e)}`); }
    setDownloading(false);
  };
  if (viewing) return <DeckViewer deck={viewing} onClose={onClose} onDownload={() => void download(viewing)} downloading={downloading} />;
  const [from, to] = periodRange(period);
  const count = reqs.filter((r) => (!from || day(r.raisedAt) >= from) && (!to || day(r.raisedAt) <= to) && !isCancelled(r)).length;
  return (
    <div className="fixed inset-0 z-[75] bg-black/40 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-lg font-bold">📽 Presentation</h2>
          <p className="text-sm text-gray-500">12 slides: how the approval flow works, then the numbers for the period you choose (requests raised in it), what's waiting, what's to pay and what needs attention.</p>
        </div>
        <div className="grid grid-cols-2 gap-2"><PeriodFilter value={period} onChange={setPeriod} label="Raised" /></div>
        <p className="text-sm text-gray-600">{periodLabel(period)} · {count} request{count === 1 ? "" : "s"}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2.5 sm:py-2 text-sm text-gray-600">Cancel</button>
          <button onClick={() => void download(make())} disabled={downloading} className="px-4 py-2.5 sm:py-2 text-sm font-semibold rounded-lg border border-blue-600 text-blue-700 disabled:opacity-50">{downloading ? "Preparing…" : "⬇ Download PPT"}</button>
          <button onClick={() => setViewing(make())} className="px-4 py-2.5 sm:py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white">▶ View</button>
        </div>
      </div>
    </div>
  );
}

function RequestList({ reqs, me, partners, mine, onOpen, onDone, onError }: {
  reqs: Req[]; me: Me; partners: Member[]; mine: boolean; onOpen: (id: number) => void;
  onDone: (msg: string) => Promise<void>; onError: (e: string) => void;
}) {
  const [q, setQ] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fPaid, setFPaid] = useState("");
  const [fType, setFType] = useState("");
  const [fWith, setFWith] = useState("");
  const [fProj, setFProj] = useState("");
  const projOptions = useMemo(() => [...new Set(reqs.map(toProj).filter(Boolean))].sort(), [reqs]);
  const [period, setPeriod] = useState<Period>(NO_PERIOD);
  const [from, to] = periodRange(period);
  const [sortK, setSortK] = useState("raised");
  const [dir, setDir] = useState(-1);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [showF, setShowF] = useState(false);
  const nF = [fStatus, fPaid, fType, fWith, fProj, period.mode].filter(Boolean).length;

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const out = reqs.filter((r) =>
      (!t || [r.requestNo, r.paidTo, r.purpose, r.raisedByName, r.type, r.projectName || "", toProj(r), ...r.payments.map((p) => p.reference)].join(" ").toLowerCase().includes(t))
      && (!fStatus || r.status === fStatus)
      && (!fProj || toProj(r) === fProj)
      && (!fType || r.type === fType)
      && (!fWith || pendingWith(r).some((a) => String(a.partnerUserId) === fWith))
      && (!from || day(r.raisedAt) >= from) && (!to || day(r.raisedAt) <= to)
      && (!fPaid || (fPaid === "paid" ? r.payments.length > 0 && r.balance <= 0.004 : fPaid === "part" ? r.payments.length > 0 && r.balance > 0.004
        : fPaid === "unpaid" ? r.payments.length === 0 : r.payments.some((p) => p.approvalsAtPayment < p.partnersAtPayment))));
    const val = (r: Req): string | number => ({
      no: r.id, raised: r.raisedAt, by: r.raisedByName.toLowerCase(), type: (r.type + r.paidTo).toLowerCase(), amt: r.amount,
      status: r.status, paid: payGroup(r), need: r.neededBy || "9999", proj: toProj(r).toLowerCase(),
    } as Record<string, string | number>)[sortK];
    // within a payment group the newest request comes first, so a printed group reads in date order
    const last = (r: Req) => (sortK === "paid" && payGroup(r) === 3 ? 1 : 0);
    return out.sort((a, b) => last(a) - last(b) || (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * dir
      || (sortK === "paid" ? (a.raisedAt < b.raisedAt ? 1 : a.raisedAt > b.raisedAt ? -1 : 0) : 0));
  }, [reqs, q, fStatus, fPaid, fType, fWith, fProj, from, to, sortK, dir]);
  const live = rows.filter((r) => !isCancelled(r));
  const nCancelled = rows.length - live.length;
  const total = live.reduce((s2, r) => s2 + r.amount, 0);
  const footer = `${live.length} request(s) · ${inr(total)}${nCancelled ? ` · ${nCancelled} cancelled (not counted)` : ""}`;

  const canApprove = (r: Req) => me.partnerUserId != null && pendingWith(r).some((a) => a.partnerUserId === me.partnerUserId);
  // Partners tick requests to approve them together
  const canSelect = (r: Req) => canApprove(r);
  const selectable = rows.filter(canSelect);
  const toApprove = [...sel].filter((id) => { const r = reqs.find((x) => x.id === id); return !!r && canApprove(r); });
  const sorter = (k: string, label: string, right = false, top?: ReactNode) => (
    <th onClick={() => { setDir(sortK === k ? -dir : 1); setSortK(k); }} className={`px-3 py-2 cursor-pointer select-none hover:text-blue-700 whitespace-nowrap align-bottom ${right ? "text-right" : "text-left"}`}>
      {top}{label} {sortK === k ? (dir > 0 ? "▲" : "▼") : "↕"}
    </th>
  );
  const approveSelected = async () => {
    if (!toApprove.length || !confirm(`Approve ${toApprove.length} selected request${toApprove.length === 1 ? "" : "s"}?`)) return;
    setBusy(true);
    try {
      const r = (await api.post<{ approved: number; skipped: string[] }>("/finance-approvals/approve-many", { ids: toApprove })).data;
      setSel(new Set());
      if (r.skipped.length) onError("Not approved: " + r.skipped.join("; "));
      await onDone(`${r.approved} approved`);
    } catch (e) { onError(errOf(e)); }
    setBusy(false);
  };
  const exportExcel = async () => {
    try {
      await downloadXlsxBook(`Finance Requests ${formatDate(todayIso()).replace(/\//g, "-")}.xlsx`, [toSheet("Requests", requestRows(rows))]);
    } catch (e) { onError(errOf(e)); }
  };
  /** Prints the rows on screen: same search, filters and order */
  const printRows = () => {
    const paidLabel: Record<string, string> = { paid: "Fully paid", part: "Part paid", unpaid: "Not paid", early: "Paid before full approval" };
    const filters = [
      fProj && `To project: ${fProj}`, fType && `Type: ${fType}`, fStatus && `Approval: ${STATUS_LABEL[fStatus] || fStatus}`, fPaid && `Payment: ${paidLabel[fPaid]}`,
      fWith && `Pending with: ${partners.find((p) => String(p.userId) === fWith)?.displayName || ""}`, period.mode && `Raised: ${periodLabel(period)}`, q.trim() && `Search: "${q.trim()}"`,
    ].filter(Boolean).join(" · ");
    // money really paid out, not what was asked for: only that can be accepted as received
    const paid = live.reduce((s2, r) => s2 + r.paidAmount, 0);
    const paidRows = live.filter((r) => r.paidAmount > 0);
    const one = (xs: string[]) => (new Set(xs).size === 1 ? xs[0] : "");
    const forProj = one(paidRows.map(toProj)), fromProj = one(paidRows.map((r) => r.projectName || ""));
    // one project's money taken from another project's account: say who accepts it. The name is filled in only when one partner raised them all
    const raiser = one(paidRows.map((r) => r.raisedByEmail.toLowerCase()));
    const receiver = partners.find((p) => raiser && p.email?.toLowerCase() === raiser)?.displayName || "______________________";
    const statement = forProj && fromProj && forProj !== fromProj
      ? `${receiver} accepts that ${inr(paid)}, paid in the ${paidRows.length} paid request(s) listed above, was taken from the ${fromProj} account for ${forProj}, against the SFT sold to Arcadia Premium. Requests not paid yet are not part of this amount.\nAll the partners below have checked this list and confirm it by signing.`
      : "The partners below have checked this list and confirm it by signing.";
    // partners by their name and order in ⚙ Approvers, so the approval lines and the signatures read the same
    const pos = (a: Approval) => { const i = partners.findIndex((p) => p.userId === a.partnerUserId); return i < 0 ? partners.length : i; };
    const nameOf = (a: Approval) => partners[pos(a)]?.displayName || a.partnerName;
    const signOrder = (r: Req) => [...r.approvals].sort((x, y) => pos(x) - pos(y));
    try {
      openPrintList({
        title: mine ? "Payment requests waiting for me" : "Payment requests",
        subtitle: `${filters || "All requests"} · Printed ${formatDate(todayIso())}`, summary: `Total ${footer} · Paid ${inr(paid)}`, logo: `${window.location.origin}/arcadia-logo.png`,
        columns: [{ title: "No.", right: true }, { title: "Request", nowrap: true }, { title: "Raised", nowrap: true }, { title: "Raised by" }, { title: "Type / Paid to", width: "19%" }, { title: "To project", width: "13%" },
          { title: "Amount", right: true, nowrap: true }, { title: "Approvals (date and time)", width: "25%" }, { title: "Payment" }],
        statement, signatures: partners.map((p) => p.displayName),
        rows: rows.map((r, i) => ({
          muted: isCancelled(r),
          cells: [String(i + 1), r.requestNo + (r.urgent ? " (urgent)" : ""), formatDate(r.raisedAt), r.raisedByName, [r.paidTo, typeText(r) + (r.vendorType ? ` · ${r.vendorType}` : "")],
            [toProj(r) || "—", r.projectName && r.projectName !== toProj(r) ? `from ${r.projectName}` : ""], inr(r.amount),
            [`${STATUS_LABEL[r.status] || r.status} · ${approvedCount(r)} of ${r.approvals.length}`, ...signOrder(r).map((a) => `${nameOf(a)}: ${a.decision === "PENDING" ? "Pending" : `${STATUS_LABEL[a.decision] || a.decision} ${formatDateTime(a.actedAt)}`}`)], payLines(r)],
        })),
        total: ["", "Total", "", "", `${live.length} request(s)${nCancelled ? `, ${nCancelled} cancelled not counted` : ""}`, "", inr(total), "", ""],
      });
    } catch (e) { onError(errOf(e)); }
  };

  return (
    <section className="space-y-3">
      <div className="bg-white rounded-xl p-3 shadow-sm space-y-2">
        <div className="flex gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Search no, paid to, purpose, UTR…" className={`${inp} flex-1 min-w-0`} />
          <button onClick={() => setShowF(!showF)} className={`sm:hidden px-3 rounded-lg border text-sm whitespace-nowrap ${nF ? "border-blue-500 text-blue-700 bg-blue-50" : "border-gray-300"}`}>Filters{nF ? ` (${nF})` : ""}</button>
          <button onClick={() => void exportExcel()} disabled={!rows.length} title="Download these rows as Excel" aria-label="Excel" className="px-3 text-sm font-semibold rounded-lg border border-green-600 text-green-700 hover:bg-green-50 disabled:opacity-50 whitespace-nowrap">⬇<span className="hidden sm:inline"> Excel</span></button>
          <button onClick={printRows} disabled={!rows.length} title="Print these rows, or save them as PDF" aria-label="Print" className="px-3 text-sm font-semibold rounded-lg border border-blue-600 text-blue-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap">🖨<span className="hidden sm:inline"> Print</span></button>
        </div>
        <div className={`${showF ? "grid" : "hidden"} grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center`}>
          {!mine && (
            <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} className={`${inp} sm:w-auto`}>
              <option value="">Approval: all</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          )}
          <select value={fPaid} onChange={(e) => setFPaid(e.target.value)} className={`${inp} sm:w-auto`}>
            <option value="">Payment: all</option><option value="paid">Fully paid</option><option value="part">Part paid</option><option value="unpaid">Not paid</option><option value="early">Paid before full approval</option>
          </select>
          <select value={fType} onChange={(e) => setFType(e.target.value)} className={`${inp} sm:w-auto`}>
            <option value="">All types</option>{me.types.map((t) => <option key={t}>{t}</option>)}
          </select>
          {projOptions.length > 0 && (
            <select value={fProj} onChange={(e) => setFProj(e.target.value)} className={`${inp} sm:w-auto`}>
              <option value="">To project: all</option>{projOptions.map((p) => <option key={p}>{p}</option>)}
            </select>
          )}
          {!mine && me.seesAll && (
            <select value={fWith} onChange={(e) => setFWith(e.target.value)} className={`${inp} sm:w-auto`}>
              <option value="">Pending with: anyone</option>{partners.map((p) => <option key={p.userId} value={p.userId}>{p.displayName}</option>)}
            </select>
          )}
          <PeriodFilter value={period} onChange={setPeriod} label="Raised" />
          <select value={`${sortK}:${dir}`} onChange={(e) => { const [k, d] = e.target.value.split(":"); setSortK(k); setDir(Number(d)); }} className={`${inp} col-span-2 md:hidden`}>
            <option value="raised:-1">Sort: newest first</option><option value="raised:1">Sort: oldest first</option>
            <option value="amt:-1">Sort: amount, high to low</option><option value="amt:1">Sort: amount, low to high</option>
            <option value="need:1">Sort: needed by, soonest</option><option value="status:1">Sort: approval status</option><option value="paid:1">Sort: not paid first</option><option value="paid:-1">Sort: paid first</option>
          </select>
          {nF > 0 && <button onClick={() => { setFStatus(""); setFPaid(""); setFType(""); setFWith(""); setFProj(""); setPeriod(NO_PERIOD); }} className="text-sm text-blue-600 hover:underline col-span-2 text-left">Clear filters</button>}
        </div>
      </div>
      {sel.size > 0 && (
        <div className="fixed sm:static bottom-0 inset-x-0 z-50 bg-blue-50 border-t sm:border border-blue-200 sm:rounded-xl px-3 py-3 sm:py-2 text-sm flex items-center gap-2 shadow-lg sm:shadow-none">
          <span>{sel.size} selected</span>
          <button onClick={() => setSel(new Set())} className="text-blue-700 hover:underline text-xs">Clear</button>
          <span className="ml-auto" />
          {toApprove.length > 0 && <button onClick={() => void approveSelected()} disabled={busy} className="px-3 py-1.5 rounded-lg bg-green-600 text-white font-semibold disabled:opacity-50">✓ Approve{toApprove.length !== sel.size ? ` ${toApprove.length}` : ""}</button>}
        </div>
      )}
      {/* Phones: one card per request */}
      <div className="md:hidden space-y-2">
        {rows.length > 0 && <div className="flex items-baseline justify-between px-1 text-sm text-gray-600"><span>{live.length} request(s)</span><span>Total <b className="text-base text-blue-700">{inr(total)}</b></span></div>}
        {selectable.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-gray-600 px-1">
            <input type="checkbox" className="w-5 h-5" checked={selectable.every((r) => sel.has(r.id))} onChange={(e) => setSel(e.target.checked ? new Set(selectable.map((r) => r.id)) : new Set())} />
            {`Select all I can approve (${selectable.length})`}
          </label>
        )}
        {rows.map((r) => (
          <div key={r.id} onClick={() => onOpen(r.id)} className={`bg-white rounded-xl shadow-sm p-3 active:bg-blue-50 flex gap-3 ${isCancelled(r) ? "opacity-50" : ""}`}>
            {canSelect(r) && (
              <input type="checkbox" className="w-5 h-5 mt-1 shrink-0" checked={sel.has(r.id)} onClick={(e) => e.stopPropagation()}
                onChange={(e) => { const s2 = new Set(sel); if (e.target.checked) s2.add(r.id); else s2.delete(r.id); setSel(s2); }} />
            )}
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 mr-auto">
                  <div className="text-xs text-gray-500">{r.requestNo} · {formatDate(r.raisedAt)}{r.urgent && <span className={`ml-1 ${chip} bg-red-100 text-red-700`}>Urgent</span>}</div>
                  <div className="font-semibold text-gray-800 break-words">{r.paidTo}</div>
                </div>
                <div className="font-bold whitespace-nowrap">{inr(r.amount)}</div>
              </div>
              <div className="text-xs text-gray-500 break-words">{typeText(r)} · by {r.raisedByName}</div>
              {toProj(r) && <div className="text-xs"><span className={`${chip} bg-teal-50 text-teal-800`}>➜ {toProj(r)}</span>{r.projectName && r.projectName !== toProj(r) && <span className="text-gray-400 ml-1">from {r.projectName}</span>}</div>}
              <div className="flex flex-wrap items-center gap-2">
                <Avatars r={r} />
                <span className={`${chip} ${STATUS_CHIP[r.status] || ""}`}>{STATUS_LABEL[r.status] || r.status}</span>
                {isOpen(r) && <span className="text-[11px] text-gray-500">with {pendingWith(r).map((a) => a.partnerName.split(" ")[0]).join(", ")}</span>}
              </div>
              <PayCell r={r} />
            </div>
          </div>
        ))}
        {!rows.length && <div className="bg-white rounded-xl p-6 text-center text-gray-400 text-sm">{mine ? "Nothing waiting for you 🎉" : "No requests match"}</div>}
        <div className="text-xs text-gray-500 px-1">{footer}</div>
      </div>
      {/* table fits the screen: scrolls both ways inside, header row stays visible */}
      <FitTable>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500 [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-gray-50 [&_th]:shadow-[inset_0_-1px_0_#e5e7eb]">
            <tr>
              {selectable.length > 0 && (
                <th className="px-3 py-2 w-8"><input type="checkbox" checked={selectable.length > 0 && selectable.every((r) => sel.has(r.id))}
                  onChange={(e) => setSel(e.target.checked ? new Set(selectable.map((r) => r.id)) : new Set())} title="Select all you can approve" /></th>
              )}
              {sorter("no", "Request")}{sorter("raised", "Raised")}{sorter("by", "Raised by")}{sorter("type", "Type / Paid to")}{sorter("proj", "To project")}{sorter("amt", "Amount", true, <div className="text-sm font-bold text-blue-700" title={`Total of the ${live.length} request(s) shown${nCancelled ? "; cancelled ones are not counted" : ""}`}><span className="text-[11px] font-semibold text-gray-500">Total </span>{inr(total)}</div>)}
              <th className="text-left px-3 py-2 align-bottom">Approvals</th>{sorter("status", "Approval")}{sorter("paid", "Payment")}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`border-t hover:bg-blue-50/40 cursor-pointer align-top ${isCancelled(r) ? "opacity-50" : ""}`} onClick={() => onOpen(r.id)}>
                {selectable.length > 0 && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    {canSelect(r) && <input type="checkbox" checked={sel.has(r.id)} onChange={(e) => { const s = new Set(sel); if (e.target.checked) s.add(r.id); else s.delete(r.id); setSel(s); }} />}
                  </td>
                )}
                <td className="px-3 py-2 font-semibold whitespace-nowrap">{r.requestNo}{r.urgent && <span className={`ml-1 ${chip} bg-red-100 text-red-700`}>Urgent</span>}</td>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.raisedAt)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{r.raisedByName}</td>
                <td className="px-3 py-2 min-w-[180px]"><div className="text-xs text-gray-500">{typeText(r)}{r.vendorType && ` · ${r.vendorType}`}</div><div>{r.paidTo}</div></td>
                <td className="px-3 py-2 min-w-[140px]"><div>{toProj(r) || "—"}</div>{r.projectName && r.projectName !== toProj(r) && <div className="text-[11px] text-gray-400">from {r.projectName}</div>}</td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{inr(r.amount)}</td>
                <td className="px-3 py-2 whitespace-nowrap"><Avatars r={r} /></td>
                <td className="px-3 py-2">
                  <span className={`${chip} ${STATUS_CHIP[r.status] || ""}`}>{STATUS_LABEL[r.status] || r.status}</span>
                  {isOpen(r) && <div className="text-[11px] text-gray-500 mt-0.5 whitespace-nowrap">with {pendingWith(r).map((a) => a.partnerName.split(" ")[0]).join(", ")}</div>}
                </td>
                <td className="px-3 py-2"><PayCell r={r} /></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={10} className="p-6 text-center text-gray-400">{mine ? "Nothing waiting for you 🎉" : "No requests match"}</td></tr>}
          </tbody>
        </table>
        <div className="sticky bottom-0 left-0 bg-white px-3 py-2 text-xs text-gray-500 border-t flex flex-wrap justify-between gap-2">
          <span>{footer}</span><span>Click a row to open it · click a column title to sort</span>
        </div>
      </FitTable>
    </section>
  );
}

/* ---------------------------------------------------------------- payments (accounts) */

function PaymentsTab({ reqs, rejected, canPay, onOpen, onPay }: { reqs: Req[]; rejected: Req[]; canPay: boolean; onOpen: (id: number) => void; onPay: (r: Req) => void }) {
  const rows = [...reqs].sort((a, b) => (a.urgent !== b.urgent ? (a.urgent ? -1 : 1) : a.raisedAt.localeCompare(b.raisedAt)));
  return (
    <section className="space-y-3">
      <div className="rounded-xl p-3 text-sm border border-dashed border-amber-400 bg-amber-50 text-amber-900">
        Every request that isn't fully paid yet. You can pay while approval is still in progress, and the payment records how many partners had approved by that day. A <b>rejected</b> request can't be paid, and the paid date can't be before the request was raised.
        {!canPay && <> Only the accounts team can record payments.</>}
      </div>
      <div className="md:hidden space-y-2">
        {[...rows, ...rejected].map((r) => {
          const rej = r.status === "REJECTED", n = approvedCount(r);
          return (
            <div key={r.id} className={`rounded-xl shadow-sm p-3 space-y-2 ${rej ? "bg-gray-100 text-gray-500" : "bg-white"}`}>
              <div className="flex items-start gap-2" onClick={() => onOpen(r.id)}>
                <div className="min-w-0 mr-auto">
                  <div className="text-xs text-gray-500">{r.requestNo} · raised {formatDate(r.raisedAt)}{r.urgent && <span className={`ml-1 ${chip} bg-red-100 text-red-700`}>Urgent</span>}</div>
                  <div className="font-semibold break-words">{r.paidTo}</div>
                  <div className="text-xs text-gray-500 break-words">{r.purpose}</div>
                </div>
                <div className="text-right whitespace-nowrap"><div className="font-bold">{inr(r.balance)}</div>
                  {r.payments.length > 0 && <div className="text-[11px] text-gray-500">of {inr(r.amount)}</div>}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Avatars r={r} /><span className={`${chip} ${rej ? "bg-red-100 text-red-700" : nChip(n, r.approvals.length)}`}>{rej ? "Rejected" : `${n} of ${r.approvals.length} approved`}</span>
                {r.neededBy && <span className="text-gray-500">needed by {formatDate(r.neededBy)}</span>}
              </div>
              {rej ? <div className="w-full text-center py-2.5 rounded-lg bg-gray-300 text-gray-600 text-sm font-semibold">🚫 Do not pay</div>
                : canPay && <button onClick={() => onPay(r)} className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold active:bg-blue-700">₹ {r.payments.length ? "Pay balance / part" : "Mark paid"}</button>}
            </div>
          );
        })}
        {!rows.length && !rejected.length && <div className="bg-white rounded-xl p-6 text-center text-gray-400 text-sm">Nothing left to pay 🎉</div>}
      </div>
      {/* table fits the screen: scrolls both ways inside, header row stays visible */}
      <FitTable>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500 [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-gray-50 [&_th]:shadow-[inset_0_-1px_0_#e5e7eb]"><tr>
            <th className="text-left px-3 py-2">Request</th><th className="text-left px-3 py-2">Paid to</th><th className="text-right px-3 py-2">To pay</th>
            <th className="text-left px-3 py-2">Approvals</th><th className="text-left px-3 py-2">Needed by</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>
            {[...rows, ...rejected].map((r) => {
              const rej = r.status === "REJECTED", n = approvedCount(r);
              return (
                <tr key={r.id} className={`border-t align-top ${rej ? "bg-gray-50 text-gray-400" : ""}`}>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap cursor-pointer" onClick={() => onOpen(r.id)}>
                    {r.requestNo}{r.urgent && <span className={`ml-1 ${chip} bg-red-100 text-red-700`}>Urgent</span>}<div className="text-xs font-normal text-gray-500">raised {formatDate(r.raisedAt)}</div>
                  </td>
                  <td className="px-3 py-2 min-w-[200px] cursor-pointer" onClick={() => onOpen(r.id)}>{r.paidTo}<div className="text-xs text-gray-500">{r.purpose}</div></td>
                  <td className="px-3 py-2 text-right whitespace-nowrap"><div className="font-semibold">{inr(r.balance)}</div>{r.payments.length > 0 && <div className="text-[11px] text-gray-500">of {inr(r.amount)} · {inr(r.paidAmount)} paid</div>}</td>
                  <td className="px-3 py-2 whitespace-nowrap"><Avatars r={r} /> <span className={`ml-1 ${chip} ${rej ? "bg-red-100 text-red-700" : nChip(n, r.approvals.length)}`}>{rej ? "Rejected" : `${n} of ${r.approvals.length}`}</span></td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.neededBy, "—")}</td>
                  <td className="px-3 py-2 text-right">
                    {rej ? <button disabled className="px-3 py-1.5 rounded-lg bg-gray-300 text-gray-600 text-xs font-semibold cursor-not-allowed whitespace-nowrap">🚫 Do not pay</button>
                      : canPay && <button onClick={() => onPay(r)} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold whitespace-nowrap">₹ {r.payments.length ? "Pay balance / part" : "Mark paid"}</button>}
                  </td>
                </tr>
              );
            })}
            {!rows.length && !rejected.length && <tr><td colSpan={6} className="p-6 text-center text-gray-400">Nothing left to pay 🎉</td></tr>}
          </tbody>
        </table>
      </FitTable>
    </section>
  );
}

function PayModal({ r, me, onClose, onSaved }: { r: Req; me: Me; onClose: () => void; onSaved: (r: Req) => Promise<void> }) {
  const [paidOn, setPaidOn] = useState(todayIso());
  const [amount, setAmount] = useState(String(Math.round(r.balance * 100) / 100));
  const [mode, setMode] = useState("NEFT / RTGS");
  const [reference, setReference] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const raised = day(r.raisedAt);
  // Approvals in place by the end of the chosen paid date
  const approvedThen = r.approvals.filter((a) => a.decision === "APPROVED" && a.actedAt && day(a.actedAt) <= paidOn).length;
  const total = r.approvals.length;
  const amt = Number(amount.replace(/,/g, "")) || 0;
  const save = async () => {
    setErr("");
    if (!(amt > 0)) return setErr("Enter the amount paid");
    if (amt > r.balance + 0.004) return setErr(`Only ${inr(r.balance)} is left to pay`);
    if (!paidOn || paidOn < raised) return setErr(`Paid date can't be before ${formatDate(raised)}, when the request was raised`);
    if (paidOn > todayIso()) return setErr("Paid date can't be in the future");
    if (!reference.trim()) return setErr("Enter the UTR / cheque / reference no");
    setSaving(true);
    try { await onSaved((await api.post<Req>(`/finance-approvals/${r.id}/payments`, { paidOn, amount: amt, mode, reference, bankAccount })).data); }
    catch (e) { setErr(errOf(e)); setSaving(false); }
  };
  void me;
  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-start justify-center sm:p-3 overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white sm:rounded-2xl shadow-xl w-full max-w-lg min-h-full sm:min-h-0 sm:mt-10 p-4 sm:p-5 space-y-3 text-sm">
        <div className="flex items-center"><h2 className="text-lg font-bold mr-auto">Record payment · {r.requestNo}</h2><button onClick={onClose} className="text-2xl leading-none text-gray-400">&times;</button></div>
        <div className="rounded-lg p-2 bg-gray-50 text-gray-700">{r.paidTo} · request {inr(r.amount)} · paid so far <b>{inr(r.paidAmount)}</b>{r.payments.length > 0 && ` in ${r.payments.length} part(s)`} · balance <b>{inr(r.balance)}</b></div>
        {approvedThen < total ? (
          <div className="rounded-lg p-3 bg-amber-50 border border-amber-300 text-amber-900">
            ⚠ Only <b>{approvedThen} of {total}</b> partners had approved by {formatDate(paidOn)}
            {pendingWith(r).length > 0 && <> (pending: {pendingWith(r).map((a) => a.partnerName).join(", ")})</>}. You can still pay; it will be recorded as <b>paid with {approvedThen} of {total} approvals</b> and shown in the reports.
          </div>
        ) : <div className="rounded-lg p-3 bg-green-50 border border-green-300 text-green-800">✓ All {total} partners have approved.</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1"><span className="text-xs text-gray-500">Paid on *</span><input type="date" value={paidOn} min={raised} max={todayIso()} onChange={(e) => setPaidOn(e.target.value)} className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Amount paid now (₹) *</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inp} /></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Mode *</span>
            <select value={mode} onChange={(e) => setMode(e.target.value)} className={inp}>{["NEFT / RTGS", "Cheque", "UPI", "Cash", "Other"].map((m) => <option key={m}>{m}</option>)}</select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">UTR / cheque / ref no *</span><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} className={inp} /></label>
          <label className="space-y-1 sm:col-span-2"><span className="text-xs text-gray-500">From bank account</span><input value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} maxLength={100} placeholder="e.g. HDFC current a/c" className={inp} /></label>
        </div>
        <p className="text-xs text-gray-500">Enter less than the balance for a part payment. The total paid can't go above {inr(r.amount)}.</p>
        {err && <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">{err}</div>}
        <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2"><button onClick={onClose} className="px-4 py-3 sm:py-2 rounded-lg border">Cancel</button>
          <button onClick={() => void save()} disabled={saving} className="px-4 py-3 sm:py-2 font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-50">{saving ? "Saving…" : "Save payment"}</button></div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- approved log */

function ApprovedLog({ reqs, onOpen }: { reqs: Req[]; onOpen: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [period, setPeriod] = useState<Period>(NO_PERIOD);
  // "" = all three, i.e. the date the request became fully approved; otherwise that partner's own approval date
  const [by, setBy] = useState("");
  const [from, to] = periodRange(period);
  const approvers = useMemo(() => {
    const m = new Map<number, string>();
    reqs.forEach((r) => r.approvals.forEach((a) => { if (!m.has(a.partnerUserId)) m.set(a.partnerUserId, a.partnerName); }));
    return [...m].map(([id, name]) => ({ id, name }));
  }, [reqs]);
  const byName = approvers.find((a) => String(a.id) === by)?.name;
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const when = (r: Req) => (by ? r.approvals.find((a) => String(a.partnerUserId) === by && a.decision === "APPROVED")?.actedAt : r.fullyApprovedAt) || "";
    return reqs.filter((r) => (!t || [r.requestNo, r.paidTo, r.purpose, r.raisedByName, r.type, ...r.payments.map((p) => p.reference)].join(" ").toLowerCase().includes(t))
      && (!by || !!when(r))
      && (!from || day(when(r)) >= from) && (!to || day(when(r)) <= to))
      .sort((a, b) => when(b).localeCompare(when(a)));
  }, [reqs, q, from, to, by]);
  const partnerNames = [...new Set(rows.flatMap((r) => r.approvals.map((a) => a.partnerName)))];
  const exportExcel = async () => {
    const actions = rows.flatMap((r) => [
      ...r.approvals.map((a) => ({ "Request": r.requestNo, "When": formatDateTime(a.actedAt), "Who": a.partnerName, "Action": STATUS_LABEL[a.decision] || a.decision, "Details": a.remarks || "" })),
      ...r.payments.map((p) => ({ "Request": r.requestNo, "When": formatDate(p.paidOn), "Who": p.recordedByName, "Action": "Paid", "Details": `${inr(p.amount)} · ${p.mode} · ${p.reference} · ${p.approvalsAtPayment} of ${p.partnersAtPayment} approvals then` })),
    ]);
    await downloadXlsxBook(`Approved Log ${formatDate(todayIso()).replace(/\//g, "-")}.xlsx`, [toSheet("Approved Requests", requestRows(rows)), toSheet("Approvals and Payments", actions)]);
  };
  return (
    <section className="space-y-3">
      <div className="rounded-xl p-3 text-sm border border-dashed border-amber-400 bg-amber-50 text-amber-900">Every fully approved request, with who approved when and how it was paid. Approvals can't be edited or deleted, so this is the record for future reviews.</div>
      <div className="bg-white rounded-xl p-3 shadow-sm flex flex-wrap gap-2 items-center">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Search approved requests…" className={`${inp} flex-1 min-w-[200px]`} />
        <select value={by} onChange={(e) => setBy(e.target.value)} className={`${inp} sm:w-auto`} title="Whose approval date the date filter looks at">
          <option value="">Approved by: all three</option>
          {approvers.map((a) => <option key={a.id} value={a.id}>Approved by {a.name}</option>)}
        </select>
        <div className="w-full sm:w-auto"><PeriodFilter value={period} onChange={setPeriod} label={byName ? `${byName} approved` : "Fully approved"} /></div>
        <button onClick={() => void exportExcel()} disabled={!rows.length} className="px-3 py-2 text-sm font-semibold rounded-lg border border-green-600 text-green-700 hover:bg-green-50 disabled:opacity-50">⬇ Excel</button>
      </div>
      <div className="md:hidden space-y-2">
        {rows.map((r) => (
          <div key={r.id} onClick={() => onOpen(r.id)} className="bg-white rounded-xl shadow-sm p-3 space-y-1.5 active:bg-blue-50">
            <div className="flex items-start gap-2">
              <div className="min-w-0 mr-auto"><div className="text-xs text-gray-500">{r.requestNo} · approved {formatDateTime(r.fullyApprovedAt)}</div><div className="font-semibold break-words">{r.paidTo}</div></div>
              <div className="font-bold whitespace-nowrap">{inr(r.amount)}</div>
            </div>
            <div className="text-xs text-gray-500 break-words">{r.purpose}</div>
            <div className="text-xs text-gray-600">{r.approvals.map((a) => `${a.partnerName.split(" ")[0]} ✓ ${formatDate(a.actedAt).slice(0, 5)}`).join(" · ")}</div>
            {r.payments.length ? r.payments.map((p) => (
              <div key={p.id} className="text-xs">{formatDate(p.paidOn)} · {inr(p.amount)} · {p.reference} <span className={`${chip} ${nChip(p.approvalsAtPayment, p.partnersAtPayment)}`}>with {p.approvalsAtPayment} of {p.partnersAtPayment}</span></div>
            )) : <div className="text-xs text-blue-700">Not paid yet</div>}
            {r.payments.length > 0 && r.balance > 0.004 && <div className="text-xs text-indigo-700">balance {inr(r.balance)}</div>}
          </div>
        ))}
        {!rows.length && <div className="bg-white rounded-xl p-6 text-center text-gray-400 text-sm">No approved requests yet</div>}
      </div>
      {/* table fits the screen: scrolls both ways inside, header row stays visible */}
      <FitTable>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500 [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-gray-50 [&_th]:shadow-[inset_0_-1px_0_#e5e7eb]"><tr>
            <th className="text-left px-3 py-2">Request</th><th className="text-left px-3 py-2">Paid to / purpose</th><th className="text-right px-3 py-2">Amount</th>
            {partnerNames.map((n) => <th key={n} className={`text-left px-3 py-2 whitespace-nowrap ${n === byName ? "bg-blue-100 text-blue-800" : ""}`}>{n}</th>)}
            <th className="text-left px-3 py-2">Fully approved</th><th className="text-left px-3 py-2">Payment</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t align-top cursor-pointer hover:bg-blue-50/40" onClick={() => onOpen(r.id)}>
                <td className="px-3 py-2 font-semibold whitespace-nowrap">{r.requestNo}<div className="text-xs text-gray-500 font-normal">{formatDate(r.raisedAt)} · {r.raisedByName}</div></td>
                <td className="px-3 py-2 min-w-[200px]">{r.paidTo}<div className="text-xs text-gray-500">{r.purpose}</div></td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{inr(r.amount)}</td>
                {partnerNames.map((n) => { const a = r.approvals.find((x) => x.partnerName === n); return <td key={n} className={`px-3 py-2 text-xs whitespace-nowrap ${n === byName ? "bg-blue-50 font-semibold" : ""}`}>{a?.actedAt ? `✓ ${formatDateTime(a.actedAt)}` : "—"}</td>; })}
                <td className="px-3 py-2 text-xs whitespace-nowrap">{formatDateTime(r.fullyApprovedAt)}</td>
                <td className="px-3 py-2 text-xs min-w-[220px]">
                  {r.payments.length ? r.payments.map((p) => (
                    <div key={p.id} className="mb-0.5">{formatDate(p.paidOn)} · {inr(p.amount)} · {p.reference} <span className={`${chip} ${nChip(p.approvalsAtPayment, p.partnersAtPayment)}`}>with {p.approvalsAtPayment} of {p.partnersAtPayment}</span></div>
                  )) : <span className="text-blue-700">Not paid yet</span>}
                  {r.payments.length > 0 && r.balance > 0.004 && <div className="text-indigo-700">balance {inr(r.balance)}</div>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6 + partnerNames.length} className="p-6 text-center text-gray-400">{reqs.length ? "No approved requests match" : "No approved requests yet"}</td></tr>}
          </tbody>
        </table>
      </FitTable>
    </section>
  );
}

/* ---------------------------------------------------------------- weekly / monthly reports */

function Reports({ reqs, partners }: { reqs: Req[]; partners: Member[] }) {
  const [kind, setKind] = useState<"week" | "month">("week");
  const today = todayIso();
  const periods = useMemo(() => Array.from({ length: 12 }, (_, i) => {
    if (kind === "week") {
      const s = addDays(mondayOf(today), -7 * i);
      return { start: s, end: addDays(s, 7), label: `${formatDate(s)} – ${formatDate(addDays(s, 6))}` };
    }
    const [y, m] = today.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const s = d.toISOString().slice(0, 10);
    const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    return { start: s, end: e, label: d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) };
  }), [kind, today]);
  const [idx, setIdx] = useState(0);
  const P = periods[Math.min(idx, periods.length - 1)];
  const prev = kind === "week" ? { start: addDays(P.start, -7), end: P.start }
    : { start: new Date(Date.UTC(+P.start.slice(0, 4), +P.start.slice(5, 7) - 2, 1)).toISOString().slice(0, 10), end: P.start };

  const live = reqs.filter((r) => !isCancelled(r));
  const stats = (s: string, e: string) => {
    const raised = live.filter((r) => day(r.raisedAt) >= s && day(r.raisedAt) < e);
    const approved = live.filter((r) => r.fullyApprovedAt && day(r.fullyApprovedAt) >= s && day(r.fullyApprovedAt) < e);
    const rejected = live.filter((r) => r.status === "REJECTED" && r.closedAt && day(r.closedAt) >= s && day(r.closedAt) < e);
    const pays = live.flatMap((r) => r.payments.map((p) => ({ p, r }))).filter(({ p }) => p.paidOn >= s && p.paidOn < e);
    const carried = live.filter((r) => day(r.raisedAt) < e && (isOpen(r) ? true : (r.fullyApprovedAt && day(r.fullyApprovedAt) >= e) || (r.closedAt && day(r.closedAt) >= e)));
    const cancelled = reqs.filter((r) => isCancelled(r) && day(r.raisedAt) >= s && day(r.raisedAt) < e);
    return { raised, approved, rejected, pays, carried, cancelled };
  };
  const cur = stats(P.start, P.end), before = stats(prev.start, prev.end);
  const sum = (rs: Req[]) => rs.reduce((s, r) => s + r.amount, 0);
  const paySum = (ps: { p: Payment }[]) => ps.reduce((s, { p }) => s + p.amount, 0);
  const change = (a: number, b: number) => (b ? <span className={`text-xs ${a > b ? "text-red-600" : "text-green-700"}`}> {a >= b ? "▲" : "▼"} {Math.abs(Math.round(((a - b) / b) * 100))}%</span> : null);
  const total = Math.max(partners.length, ...cur.pays.map(({ p }) => p.partnersAtPayment), 1);
  const groups = Array.from({ length: total + 1 }, (_, i) => total - i).map((n) => {
    const g = cur.pays.filter(({ p }) => p.approvalsAtPayment === n);
    return { n, g, later: new Set(g.filter(({ r }) => r.status === "APPROVED").map(({ r }) => r.id)).size, still: new Set(g.filter(({ r }) => r.status !== "APPROVED").map(({ r }) => r.id)).size };
  });
  const rejPaid = cur.pays.filter(({ r }) => r.status === "REJECTED");
  const perPartner = partners.map((pt) => {
    const acts = live.flatMap((r) => r.approvals.filter((a) => a.partnerUserId === pt.userId && a.actedAt && day(a.actedAt) >= P.start && day(a.actedAt) < P.end).map((a) => ({ a, r })));
    const resp = acts.filter(({ a }) => a.decision !== "PENDING").map(({ a, r }) => (Date.parse(a.actedAt!) - Date.parse(r.raisedAt)) / 36e5);
    return {
      name: pt.displayName, approved: acts.filter(({ a }) => a.decision === "APPROVED").length, rejected: acts.filter(({ a }) => a.decision === "REJECTED").length,
      queries: acts.filter(({ a }) => a.decision === "QUERY").length,
      pending: live.filter((r) => pendingWith(r).some((a) => a.partnerUserId === pt.userId)).length,
      avg: resp.length ? resp.reduce((a, b) => a + b, 0) / resp.length : null,
    };
  });
  const types = [...new Set(cur.raised.map((r) => r.type))].map((t) => {
    const rs = cur.raised.filter((r) => r.type === t);
    return { t, n: rs.length, paid: rs.filter((r) => r.payments.length).length, amt: sum(rs) };
  }).sort((a, b) => b.amt - a.amt);
  const hrs = (h: number | null) => (h == null ? "—" : h < 24 ? `${Math.max(1, Math.round(h))} h` : `${(h / 24).toFixed(1)} days`);

  const exportExcel = async () => {
    const title = `${kind === "week" ? "Weekly" : "Monthly"} report · ${P.label}`;
    const summary: SheetSpec = { name: "Summary", rows: [
      [title], [],
      ["", "Count", "Amount (₹)", "Previous count", "Previous amount (₹)"],
      ["Raised", cur.raised.length, sum(cur.raised), before.raised.length, sum(before.raised)],
      ["Fully approved", cur.approved.length, sum(cur.approved), before.approved.length, sum(before.approved)],
      ["Rejected", cur.rejected.length, sum(cur.rejected), before.rejected.length, sum(before.rejected)],
      ["Payments made", cur.pays.length, paySum(cur.pays), before.pays.length, paySum(before.pays)],
      ["Still pending at period end", cur.carried.length, sum(cur.carried), before.carried.length, sum(before.carried)],
      ["Cancelled (not counted above)", cur.cancelled.length, sum(cur.cancelled), before.cancelled.length, sum(before.cancelled)],
      [], ["Paid vs approvals at time of payment"], ["Paid with", "Payments", "Amount (₹)", "Fully approved later", "Still not fully approved"],
      ...groups.map((x) => [x.n === 0 ? "0 approvals" : `${x.n} of ${total} approvals`, x.g.length, paySum(x.g), x.n >= total ? "" : x.later, x.n >= total ? "" : x.still]),
      ["Rejected but paid", rejPaid.length, paySum(rejPaid), "", ""],
      [], ["Each partner"], ["Partner", "Approved", "Rejected", "Queries", "Pending now", "Avg response"],
      ...perPartner.map((p) => [p.name, p.approved, p.rejected, p.queries, p.pending, hrs(p.avg)]),
      [], ["By type"], ["Type", "Requests", "With payments", "Amount (₹)"], ...types.map((t) => [t.t, t.n, t.paid, t.amt]),
    ] };
    const payRows = cur.pays.map(({ p, r }) => ({
      "Request": r.requestNo, "Paid to": r.paidTo, "Paid on": formatDate(p.paidOn), "Amount (₹)": p.amount, "Mode": p.mode, "Reference": p.reference,
      "Bank account": p.bankAccount || "", "Approvals then": `${p.approvalsAtPayment} of ${p.partnersAtPayment}`, "Approval now": STATUS_LABEL[r.status], "Recorded by": p.recordedByName,
    }));
    await downloadXlsxBook(`${kind === "week" ? "Weekly" : "Monthly"} Finance Report ${P.label.replace(/\//g, "-")}.xlsx`,
      [summary, toSheet("Payments", payRows), toSheet("Requests Raised", requestRows(cur.raised))]);
  };

  const box = (label: string, n: number, amt: number, prevN: number) => (
    <div className="bg-gray-50 rounded-lg p-3"><div className="text-xs text-gray-500">{label} ({n}){change(n, prevN)}</div><b className="text-lg">{lakh(amt)}</b></div>
  );
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex bg-white rounded-lg border overflow-hidden text-sm">
          {(["week", "month"] as const).map((k) => <button key={k} onClick={() => { setKind(k); setIdx(0); }} className={`px-3 py-1.5 ${kind === k ? "bg-blue-50 text-blue-700 font-semibold" : ""}`}>{k === "week" ? "Weekly" : "Monthly"}</button>)}
        </div>
        <select value={idx} onChange={(e) => setIdx(Number(e.target.value))} className="border rounded-lg px-2 py-1.5 text-sm bg-white">
          {periods.map((p, i) => <option key={p.start} value={i}>{p.label}</option>)}
        </select>
        <button onClick={() => void exportExcel()} className="ml-auto px-3 py-2 text-sm font-semibold rounded-lg border border-green-600 text-green-700 hover:bg-green-50">⬇ Excel</button>
      </div>
      <div className="bg-white rounded-xl p-5 shadow-sm space-y-5">
        <div className="flex flex-wrap justify-between gap-2"><h3 className="text-lg font-bold">{kind === "week" ? "Weekly" : "Monthly"} report · {P.label}</h3><span className="text-xs text-gray-500">▲▼ compared with the previous {kind}</span></div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
          {box("Raised", cur.raised.length, sum(cur.raised), before.raised.length)}
          {box("Fully approved", cur.approved.length, sum(cur.approved), before.approved.length)}
          {box("Rejected", cur.rejected.length, sum(cur.rejected), before.rejected.length)}
          {box("Payments made", cur.pays.length, paySum(cur.pays), before.pays.length)}
          {box("Pending at period end", cur.carried.length, sum(cur.carried), before.carried.length)}
        </div>
        <div>
          <h4 className="font-semibold mb-2">Paid vs approvals at time of payment</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-sm max-w-3xl"><thead className="text-xs text-gray-500"><tr><th className="text-left py-1">Paid with</th><th className="text-right">Payments</th><th className="text-right">Amount</th><th className="text-right">Fully approved later</th><th className="text-right">Still not fully approved</th></tr></thead>
              <tbody>
                {groups.map((x) => (
                  <tr key={x.n} className="border-t"><td className="py-1.5"><span className={`${chip} ${nChip(x.n, total)}`}>{x.n === 0 ? "0 approvals" : `${x.n} of ${total} approvals`}</span></td>
                    <td className="text-right">{x.g.length}</td><td className="text-right">{inr(paySum(x.g))}</td><td className="text-right">{x.n >= total ? "—" : x.later}</td>
                    <td className={`text-right ${x.n < total && x.still ? "text-red-600 font-semibold" : ""}`}>{x.n >= total ? "—" : x.still}</td></tr>
                ))}
                <tr className="border-t"><td className="py-1.5"><span className={`${chip} bg-gray-800 text-white`}>Rejected but paid</span></td><td className={`text-right ${rejPaid.length ? "text-red-600 font-semibold" : ""}`}>{rejPaid.length}</td><td className="text-right">{inr(paySum(rejPaid))}</td><td className="text-right">—</td><td className="text-right">—</td></tr>
                <tr className="border-t font-semibold"><td className="py-1.5">Total paid</td><td className="text-right">{cur.pays.length}</td><td className="text-right">{inr(paySum(cur.pays))}</td><td /><td /></tr>
              </tbody></table>
          </div>
        </div>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <div className="overflow-x-auto">
            <h4 className="font-semibold mb-2">Each partner this {kind}</h4>
            <table className="w-full"><thead className="text-xs text-gray-500"><tr><th className="text-left py-1">Partner</th><th className="text-right">Approved</th><th className="text-right">Rejected</th><th className="text-right">Queries</th><th className="text-right">Pending now</th><th className="text-right">Avg response</th></tr></thead>
              <tbody>{perPartner.map((p) => <tr key={p.name} className="border-t"><td className="py-1.5">{p.name}</td><td className="text-right">{p.approved}</td><td className="text-right">{p.rejected}</td><td className="text-right">{p.queries}</td><td className="text-right">{p.pending}</td><td className="text-right">{hrs(p.avg)}</td></tr>)}</tbody></table>
          </div>
          <div className="overflow-x-auto">
            <h4 className="font-semibold mb-2">By type (raised this {kind})</h4>
            <table className="w-full"><thead className="text-xs text-gray-500"><tr><th className="text-left py-1">Type</th><th className="text-right">Requests</th><th className="text-right">With payments</th><th className="text-right">Amount</th></tr></thead>
              <tbody>{types.length ? types.map((t) => <tr key={t.t} className="border-t"><td className="py-1.5">{t.t}</td><td className="text-right">{t.n}</td><td className="text-right">{t.paid}</td><td className="text-right">{inr(t.amt)}</td></tr>)
                : <tr><td colSpan={4} className="py-2 text-gray-400">No requests raised</td></tr>}</tbody></table>
          </div>
        </div>
        <p className="text-xs text-gray-500">A reminder mail goes out every day at 9:00 AM (Sundays included): each partner gets the requests waiting for them, and the accounts team gets everything still open.</p>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- raise */

function RaiseForm({ me, inv, onShowStatement, onCancel, onCreated, onError, onTypesChanged }: {
  me: Me; inv: InvoiceData | null; onShowStatement: (vendor: string) => void; onCancel: () => void; onCreated: (r: Req) => Promise<void>; onError: (e: string) => void; onTypesChanged: () => Promise<void>;
}) {
  const [newType, setNewType] = useState<string | null>(null);
  const [addingType, setAddingType] = useState(false);
  const addType = async () => {
    const name = (newType || "").trim().replace(/\s+/g, " ");
    if (!name) return;
    setAddingType(true);
    try {
      const list = (await api.post<TypeRow[]>("/finance-approvals/types", { name })).data;
      await onTypesChanged();
      set("type", list.find((t) => t.name.toLowerCase() === name.toLowerCase())?.name || name);
      setNewType(null);
    } catch (e) { setErr(errOf(e)); }
    setAddingType(false);
  };
  const [projects, setProjects] = useState<{ id: number; name: string }[]>([]);
  const [f, setF] = useState({ projectName: "", toProjectName: "", type: me.types[0], typeNotes: "", paidTo: "", vendorType: "", amount: "", paymentMode: me.modes[0], neededBy: "", purpose: "", billRemarks: "", urgent: false });
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  // vendor invoices this payment is for, or an advance with no invoice
  const [picked, setPicked] = useState<number[]>([]);
  const [advance, setAdvance] = useState(false);
  useEffect(() => { setPicked([]); setAdvance(false); }, [f.paidTo]);
  // vendor type / vendor lists, with "+ Add new …" (saved at once, so everyone sees them next time)
  const [vTypes, setVTypes] = useState<string[]>(me.vendorTypes || []);
  const [vendors, setVendors] = useState<Vendor[]>(me.vendors || []);
  const [newVT, setNewVT] = useState<string | null>(null);
  const [newV, setNewV] = useState<string | null>(null);
  const [addingV, setAddingV] = useState(false);
  const [addVendor, setAddVendor] = useState(false);
  const shownVendors = f.vendorType ? vendors.filter((v) => !v.vendorType || v.vendorType === f.vendorType) : vendors;
  const addVendorOption = async (kind: "VENDOR_TYPE" | "VENDOR", name: string) => {
    if (!name.trim()) return;
    setAddingV(true); setErr("");
    try {
      const r = (await api.post<{ added: string; vendorTypes: string[]; vendors: Vendor[] }>("/finance-approvals/vendor-options", { kind, name, vendorType: f.vendorType || null })).data;
      setVTypes(r.vendorTypes); setVendors(r.vendors);
      if (kind === "VENDOR_TYPE") { setF((x) => ({ ...x, vendorType: r.added, paidTo: "" })); setNewVT(null); }
      else { set("paidTo", r.added); setNewV(null); }
    } catch (e) { setErr(errOf(e)); }
    setAddingV(false);
  };
  const pickVendorType = (v: string) => {
    if (v === "__new__") { setNewVT(""); return; }
    setNewVT(null);
    // keep the vendor only if it fits the new type
    setF((x) => ({ ...x, vendorType: v, paidTo: vendors.some((o) => o.name === x.paidTo && (!o.vendorType || o.vendorType === v)) ? x.paidTo : "" }));
  };
  const pickVendor = (v: string) => {
    if (v === "__new__") { setAddVendor(true); return; }
    setNewV(null);
    const t = vendors.find((o) => o.name === v)?.vendorType;
    setF((x) => ({ ...x, paidTo: v, vendorType: x.vendorType || t || "" }));
  };
  const addRow = (val: string, setVal: (s: string) => void, onAdd: () => void, onClose: () => void, ph: string, max: number) => (
    <span className="flex gap-2 pt-1">
      <input autoFocus value={val} onChange={(e) => setVal(e.target.value)} maxLength={max} placeholder={ph}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onAdd(); } }} className={inp} />
      <button type="button" onClick={onAdd} disabled={addingV || !val.trim()} className="px-3 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50">{addingV ? "…" : "Add"}</button>
      <button type="button" onClick={onClose} className="px-2 text-gray-500 text-sm">✕</button>
    </span>
  );
  const [err, setErr] = useState("");
  // Arcadia is the default project; any other can still be chosen
  useEffect(() => {
    api.get<{ id: number; name: string }[]>("/projects/active").then((r) => {
      setProjects(r.data);
      const def = r.data.find((p) => /arcadia/i.test(p.name)) || (r.data.length === 1 ? r.data[0] : undefined);
      if (def) setF((x) => (x.projectName ? x : { ...x, projectName: def.name, toProjectName: x.toProjectName || def.name }));
    }).catch(() => {});
  }, []);
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const amt = Number(f.amount.replace(/,/g, "")) || 0;
  const submit = async () => {
    setErr("");
    if (!f.toProjectName) return setErr("Choose the project the money is spent on (To project)");
    if (f.type === "Other" && !f.typeNotes.trim()) return setErr("Payment type is \"Other\": please write the reason in the notes box");
    if (!f.vendorType.trim()) return setErr("Choose the vendor type (Iron / Steel, Cement, Labour, Sub Contractor …)");
    if (!f.paidTo.trim()) return setErr("Enter the vendor name / company name");
    if (!(amt > 0)) return setErr("Enter an amount greater than 0");
    if (!f.purpose.trim()) return setErr("Enter the purpose");
    if (!file && !picked.length && !f.billRemarks.trim()) return setErr("No bill attached: please enter the remarks (or attach the bill, or tick the vendor invoice)");
    if (file && file.size > 15 * 1024 * 1024) return setErr("The attachment is larger than 15 MB");
    setSaving(true);
    try {
      let r = (await api.post<Req>("/finance-approvals", { ...f, typeNotes: f.type === "Other" ? f.typeNotes : null, amount: amt, neededBy: f.neededBy || null, withBill: !!file, billRemarks: file || picked.length ? null : f.billRemarks, invoiceIds: picked, advance: advance && !picked.length })).data;
      if (file) {
        const fd = new FormData(); fd.append("file", file);
        try { r = (await api.post<Req>(`/finance-approvals/${r.id}/attachment`, fd)).data; }
        catch (e) { onError(`${r.requestNo} was raised, but the attachment could not be added: ${errOf(e)}. Open the request to try again.`); }
      }
      await onCreated(r);
    } catch (e) { setErr(errOf(e)); }
    setSaving(false);
  };
  const partners = me.members.filter((m) => m.role === "PARTNER");
  return (
    <section className="grid lg:grid-cols-3 gap-4">
      <div className="bg-white rounded-xl p-4 sm:p-5 shadow-sm lg:col-span-2 space-y-4">
        <h2 className="text-lg font-bold">Raise a request</h2>
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <label className="space-y-1"><span className="text-xs text-gray-500">From project (money comes from)</span>
            <select value={f.projectName} onChange={(e) => set("projectName", e.target.value)} className={inp}><option value="">—</option>{projects.map((p) => <option key={p.id}>{p.name}</option>)}</select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">To project (money is spent on) *</span>
            <select value={f.toProjectName} onChange={(e) => set("toProjectName", e.target.value)} className={`${inp} ${f.toProjectName && f.toProjectName !== f.projectName ? "border-teal-500 bg-teal-50/40" : ""}`}><option value="">— choose —</option>{projects.map((p) => <option key={p.id}>{p.name}</option>)}</select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Payment type *</span>
            <select value={newType !== null ? "__new__" : f.type} onChange={(e) => { if (e.target.value === "__new__") setNewType(""); else { setNewType(null); set("type", e.target.value); } }} className={inp}>
              {me.types.map((t) => <option key={t}>{t}</option>)}
              {me.canManageTypes && <option value="__new__">+ Add new type…</option>}
            </select>
            {newType !== null && (
              <span className="flex gap-2 pt-1">
                <input autoFocus value={newType} onChange={(e) => setNewType(e.target.value)} maxLength={40} placeholder="New type name"
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addType(); } }} className={inp} />
                <button type="button" onClick={() => void addType()} disabled={addingType || !newType.trim()} className="px-3 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50">{addingType ? "…" : "Add"}</button>
                <button type="button" onClick={() => setNewType(null)} className="px-2 text-gray-500 text-sm">✕</button>
              </span>
            )}</label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Vendor type *</span>
            <select value={newVT !== null ? "__new__" : f.vendorType} onChange={(e) => pickVendorType(e.target.value)} className={inp}>
              <option value="">— choose —</option>
              {vTypes.map((v) => <option key={v}>{v}</option>)}
              <option value="__new__">+ Add new vendor type…</option>
            </select>
            {newVT !== null && addRow(newVT, setNewVT, () => void addVendorOption("VENDOR_TYPE", newVT), () => setNewVT(null), "New vendor type, e.g. Glass / Aluminium", 60)}</label>
          {f.type === "Other" && (
            <label className="space-y-1 sm:col-span-2"><span className="text-xs text-gray-500">Notes: reason for "Other" *</span>
              <textarea rows={2} value={f.typeNotes} onChange={(e) => set("typeNotes", e.target.value)} maxLength={1000} placeholder="What is this payment for, and why it doesn't fit the other types" className={`${inp} border-amber-400 bg-amber-50/40`} /></label>
          )}
          <label className="space-y-1"><span className="text-xs text-gray-500">Vendor name / Company name *</span>
            <select value={newV !== null ? "__new__" : f.paidTo} onChange={(e) => pickVendor(e.target.value)} className={inp}>
              <option value="">{f.vendorType ? `— choose (${shownVendors.length} for ${f.vendorType}) —` : "— choose —"}</option>
              {shownVendors.map((v) => <option key={v.name} value={v.name}>{v.name}{!f.vendorType && v.vendorType ? ` (${v.vendorType})` : ""}</option>)}
              <option value="__new__">+ Add new vendor / company…</option>
            </select>
            {newV !== null && addRow(newV, setNewV, () => void addVendorOption("VENDOR", newV), () => setNewV(null), `New ${f.vendorType} vendor / company name`, 200)}</label>
          {(() => {
            const vs = f.paidTo ? inv?.vendors.find((x) => x.name.toLowerCase() === f.paidTo.toLowerCase()) : undefined;
            const bal = vs ? vs.pending : 0;
            return (
              <label className="space-y-1"><span className="text-xs text-gray-500">Current balance of this vendor (₹)</span>
                <input disabled value={!f.paidTo ? "Choose a vendor" : inr(bal)} title="Invoices entered − paid against them"
                  className={`${inp} bg-gray-100 cursor-not-allowed font-bold ${!f.paidTo ? "text-gray-400 font-normal" : bal > 0 ? "text-red-600" : "text-green-700"}`} />
                {f.paidTo && <span className="text-xs text-gray-500">{vs ? `Invoiced ${inr(vs.invoiced)} · Paid ${inr(vs.paid)}${vs.inRequest ? ` · ${inr(vs.inRequest)} already in a request` : ""}` : "No invoices entered for this vendor yet"}</span>}
              </label>
            );
          })()}
          {f.paidTo && newV === null && (
            <VendorPendingBox vendor={f.paidTo} data={inv} picked={picked} setPicked={setPicked} advance={advance} setAdvance={setAdvance} amount={amt}
              onAmount={(a) => set("amount", a > 0 ? String(Math.round(a * 100) / 100) : "")} onShowStatement={() => onShowStatement(f.paidTo)} />
          )}
          <label className="space-y-1"><span className="text-xs text-gray-500">Amount (₹) *</span><input inputMode="decimal" value={f.amount} onChange={(e) => set("amount", e.target.value)} placeholder="0" className={inp} />
            {amt > 0 && <span className="text-xs text-gray-500">{inr(amt)}</span>}</label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Payment mode</span>
            <select value={f.paymentMode} onChange={(e) => set("paymentMode", e.target.value)} className={inp}>{me.modes.map((m) => <option key={m}>{m}</option>)}</select></label>
          <label className="space-y-1"><span className="text-xs text-gray-500">Needed by</span><input type="date" value={f.neededBy} onChange={(e) => set("neededBy", e.target.value)} className={inp} /></label>
          <label className="space-y-1 sm:col-span-2"><span className="text-xs text-gray-500">Purpose *</span><textarea rows={2} value={f.purpose} onChange={(e) => set("purpose", e.target.value)} maxLength={2000} placeholder="e.g. Steel for C2 villas, bill no …" className={inp} /></label>
          <div className="sm:col-span-2 flex flex-wrap gap-2 items-center">
            <span className="text-xs text-gray-500 w-full sm:w-auto">Priority</span>
            <button type="button" onClick={() => set("urgent", false)} className={`flex-1 sm:flex-none px-4 py-2.5 sm:py-1.5 rounded-lg border ${!f.urgent ? "bg-blue-600 text-white border-blue-600" : "border-gray-300"}`}>Normal</button>
            <button type="button" onClick={() => set("urgent", true)} className={`flex-1 sm:flex-none px-4 py-2.5 sm:py-1.5 rounded-lg border ${f.urgent ? "bg-red-600 text-white border-red-600" : "border-gray-300"}`}>🔴 Urgent</button>
          </div>
          <label className="sm:col-span-2 border-2 border-dashed rounded-lg p-4 text-center text-gray-500 cursor-pointer hover:bg-gray-50">
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.doc,.docx" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            {file ? <>📎 {file.name} <button type="button" onClick={(e) => { e.preventDefault(); setFile(null); }} className="ml-2 text-red-600 text-xs">remove</button></> : "📎 Attach bill, quotation or proof (PDF / photo / Excel / Word, up to 15 MB)"}
          </label>
          {!file && !picked.length && (
            <label className="space-y-1 sm:col-span-2"><span className="text-xs text-gray-500">Remarks: no bill attached *</span>
              <textarea rows={2} value={f.billRemarks} onChange={(e) => set("billRemarks", e.target.value)} maxLength={2000} placeholder="Why there is no bill yet, and what backs this payment (e.g. bill to follow, advance against PO no …)" className={`${inp} border-amber-400 bg-amber-50/40`} /></label>
          )}
        </div>
        {err && <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{err}</div>}
        <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2"><button onClick={onCancel} className="px-4 py-3 sm:py-2 text-sm rounded-lg border">Cancel</button>
          <button onClick={() => void submit()} disabled={saving || !partners.length} className="px-4 py-3 sm:py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-50">{saving ? "Sending…" : "Submit for approval"}</button></div>
      </div>
      {addVendor && <VendorModal v={null} vendorTypes={vTypes} full={me.seesAll} presetType={f.vendorType} onClose={() => setAddVendor(false)}
        onSaved={async (name, type) => {
          setAddVendor(false);
          setVendors((xs) => [...xs.filter((x) => x.name !== name), { name, vendorType: type }]);
          setVTypes((ts) => (ts.some((t) => t.toLowerCase() === type.toLowerCase()) ? ts : [...ts, type]));
          setF((x) => ({ ...x, paidTo: name, vendorType: type })); setNewV(null);
        }} />}
      <div className="space-y-3">
        <div className="bg-white rounded-xl p-4 shadow-sm text-sm">
          <h3 className="font-semibold mb-2">What happens next</h3>
          <ol className="space-y-2 list-decimal ml-4 text-gray-700">
            <li>It goes to <b>all {partners.length || ""} partners at the same time</b>{partners.length ? ` (${partners.map((p) => p.displayName).join(", ")})` : ""}, by mail and on this page.</li>
            <li>Each partner approves from their own login, in any order. Every request needs all of them, whatever the amount.</li>
            <li>Accounts can pay once the request exists, even while approval is in progress. Each payment records how many partners had approved by that day.</li>
            <li>If any partner <b className="text-red-700">rejects</b> it, Accounts can't pay it.</li>
            <li>When all approve, it becomes <b className="text-green-700">Approved</b> and is added to the Approved Log.</li>
          </ol>
        </div>
        {!me.seesAll && <div className="rounded-xl p-3 text-sm border border-dashed border-amber-400 bg-amber-50 text-amber-900">You'll see the requests you raise under 📋 My Requests.</div>}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- detail */

function DetailModal({ r, me, onClose, onPay, onChanged, onError }: {
  r: Req; me: Me; onClose: () => void; onPay: () => void; onChanged: (r: Req, msg?: string) => Promise<void>;
  onError: (e: string) => void;
}) {
  const [remarks, setRemarks] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const mine = me.partnerUserId != null ? r.approvals.find((a) => a.partnerUserId === me.partnerUserId) : undefined;
  const canDecide = !!mine && (mine.decision === "PENDING" || mine.decision === "QUERY") && isOpen(r);
  const isRequester = r.raisedByEmail.toLowerCase() === me.email.toLowerCase();
  // Requests are never deleted. The admin can cancel any unpaid request; the requester can cancel their own before any partner acts.
  const canCancel = !isCancelled(r) && r.payments.length === 0
    && (me.admin || (isRequester && r.status === "PENDING" && r.approvals.every((a) => a.decision === "PENDING")));
  const canAttach = !isCancelled(r) && (isRequester || me.seesAll);
  const rej = r.status === "REJECTED";

  const act = async (fn: () => Promise<Req>, msg: string) => {
    setBusy(true);
    try { await onChanged(await fn(), msg); setRemarks(""); setComment(""); }
    catch (e) { onError(errOf(e)); }
    setBusy(false);
  };
  const decide = (decision: string) => {
    if (decision !== "APPROVED" && !remarks.trim()) { onError(decision === "REJECTED" ? "Please give a reason for rejecting" : "Please type your question"); return; }
    if (decision === "REJECTED" && !confirm(`Reject ${r.requestNo}? Accounts will not be able to pay it.`)) return;
    void act(async () => (await api.post<Req>(`/finance-approvals/${r.id}/decision`, { decision, remarks })).data,
      decision === "APPROVED" ? "Your approval is recorded" : decision === "REJECTED" ? "Rejected" : "Question sent");
  };
  const openAttachment = () => openFilePopup(`/finance-approvals/${r.id}/attachment`, r.attachmentName || "attachment");
  const upload = async (file: File) => {
    if (file.size > 15 * 1024 * 1024) { onError("The attachment is larger than 15 MB"); return; }
    const fd = new FormData(); fd.append("file", file);
    await act(async () => (await api.post<Req>(`/finance-approvals/${r.id}/attachment`, fd)).data, "Attachment added");
  };
  const cancelRequest = () => {
    const reason = window.prompt(`Cancel ${r.requestNo} (${inr(r.amount)} to ${r.paidTo})?\n\nIt stays on record but is no longer counted anywhere. Please give the reason:`);
    if (reason === null) return;
    if (!reason.trim()) { onError("Please give a reason for cancelling"); return; }
    void act(async () => (await api.post<Req>(`/finance-approvals/${r.id}/cancel`, { reason })).data, `${r.requestNo} cancelled`);
  };
  const removePayment = async (p: Payment) => {
    if (!confirm(`Remove the payment of ${inr(p.amount)} dated ${formatDate(p.paidOn)} (${p.reference})? It stays in the history.`)) return;
    await act(async () => (await api.delete<Req>(`/finance-approvals/${r.id}/payments/${p.id}`)).data, "Payment removed");
  };

  const payHead = rej ? (r.payments.length ? `🚫 Rejected by a partner after ${inr(r.paidAmount)} was paid. No more payments allowed.` : "🚫 Rejected by a partner. Accounts can't pay this request.")
    : isCancelled(r) ? (r.status === "CANCELLED" ? `🚫 Cancelled by ${r.cancelledByName || "—"}${r.closedAt ? " on " + formatDateTime(r.closedAt) : ""}${r.cancelReason ? `: ${r.cancelReason}` : ""} · not counted in any totals` : "Withdrawn by the requester · not counted in any totals")
    : !r.payments.length ? `Not paid yet · ${approvedCount(r)} of ${r.approvals.length} approvals so far`
    : r.balance > 0.004 ? `💰 Part paid ${inr(r.paidAmount)} of ${inr(r.amount)} · balance ${inr(r.balance)}`
    : `💰 Fully paid ${inr(r.paidAmount)}${r.payments.length > 1 ? ` in ${r.payments.length} parts` : ""}`;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center sm:p-3 overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white sm:rounded-2xl shadow-xl w-full max-w-3xl min-h-full sm:min-h-0 sm:mt-6 sm:mb-6 p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-2">
          <div className="mr-auto min-w-0">
            <div className="text-xs text-gray-500">{r.requestNo} · raised {formatDateTime(r.raisedAt)} by {r.raisedByName}</div>
            <h2 className="text-lg font-bold break-words">{r.paidTo}{r.vendorType && <span className={`ml-2 align-middle ${chip} bg-slate-100 text-slate-700`}>{r.vendorType}</span>}</h2>
            <div className="text-sm text-gray-500 break-words">{typeText(r)} · {r.purpose}</div>
          </div>
          <div className="text-right"><div className="text-xl sm:text-2xl font-bold whitespace-nowrap">{inr(r.amount)}</div>
            <span className={`${chip} ${STATUS_CHIP[r.status]}`}>{STATUS_LABEL[r.status]}</span>{r.urgent && <span className={`ml-1 ${chip} bg-red-100 text-red-700`}>Urgent</span>}</div>
          <button onClick={onClose} aria-label="Close" className="text-3xl sm:text-2xl leading-none text-gray-400 ml-1 -mt-1 px-1">&times;</button>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {r.approvals.map((a) => {
            const look = a.decision === "APPROVED" ? ["border-green-300 bg-green-50", "✓ Approved", "text-green-700"] : a.decision === "REJECTED" ? ["border-red-300 bg-red-50", "✕ Rejected", "text-red-700"]
              : a.decision === "QUERY" ? ["border-orange-300 bg-orange-50", "❓ Query", "text-orange-700"] : ["border-gray-200 bg-gray-50", "Waiting", "text-gray-500"];
            return (
              <div key={a.partnerUserId} className={`border rounded-xl p-2 sm:p-3 min-w-0 ${look[0]}`}>
                <div className="hidden sm:block text-xs text-gray-500">Partner</div><div className="font-semibold text-xs sm:text-base break-words">{a.partnerName}{a.partnerUserId === me.partnerUserId ? " (you)" : ""}</div>
                <div className={`text-xs sm:text-sm font-semibold mt-1 ${look[2]}`}>{look[1]}</div><div className="text-[11px] sm:text-xs text-gray-500">{a.actedAt ? formatDateTime(a.actedAt) : "—"}</div>
                {a.remarks && <div className="text-xs mt-1 break-words">“{a.remarks}”</div>}
              </div>
            );
          })}
        </div>

        {canDecide && (
          <div className="sticky bottom-0 -mx-4 sm:mx-0 bg-blue-50 border-t sm:border border-blue-200 sm:rounded-xl p-3 space-y-2 z-10 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] sm:shadow-none">
            <div className="text-sm font-semibold">Your decision</div>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={1000} className={inp} placeholder="Remarks (required for Reject or Query)" />
            <div className="grid grid-cols-3 sm:flex sm:justify-end gap-2">
              <button disabled={busy} onClick={() => decide("QUERY")} className="px-3 py-3 sm:py-2 text-sm rounded-lg border border-amber-400 text-amber-800 bg-white disabled:opacity-50">❓ Query</button>
              <button disabled={busy} onClick={() => decide("REJECTED")} className="px-3 py-3 sm:py-2 text-sm rounded-lg border border-red-400 text-red-700 bg-white disabled:opacity-50">✕ Reject</button>
              <button disabled={busy} onClick={() => decide("APPROVED")} className="px-4 py-3 sm:py-2 text-sm font-semibold rounded-lg bg-green-600 text-white disabled:opacity-50">✓ Approve</button>
            </div>
          </div>
        )}

        <div className={`rounded-xl p-3 border text-sm ${rej ? "bg-gray-800 text-white border-gray-800" : r.payments.some((p) => p.approvalsAtPayment < p.partnersAtPayment) ? "border-amber-300 bg-amber-50" : "border-blue-200 bg-blue-50"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto">{payHead}</span>
            {me.canPay && !rej && !isCancelled(r) && r.balance > 0.004 && (
              <button onClick={onPay} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold whitespace-nowrap">₹ {r.payments.length ? "Pay balance / part" : "Mark paid"}</button>
            )}
          </div>
          {r.payments.length > 0 && (
            <div className="sm:hidden mt-2 space-y-1.5">
              {r.payments.map((p, i) => (
                <div key={p.id} className="border-t border-gray-200/60 pt-1.5 text-xs">
                  <div className="flex justify-between gap-2"><span>Part {i + 1} · {formatDate(p.paidOn)}</span><b className="whitespace-nowrap">{inr(p.amount)}</b></div>
                  <div className="flex justify-between gap-2 items-center">
                    <span className="break-all">{p.mode} · {p.reference} · {p.recordedByName}</span>
                    <span className={`${chip} ${nChip(p.approvalsAtPayment, p.partnersAtPayment)}`}>{p.approvalsAtPayment} of {p.partnersAtPayment}</span>
                  </div>
                  {me.admin && <button onClick={() => void removePayment(p)} className="text-red-500 hover:underline">remove</button>}
                </div>
              ))}
            </div>
          )}
          {r.payments.length > 0 && (
            <div className="hidden sm:block overflow-x-auto"><table className="w-full text-xs mt-2"><thead className={rej ? "text-gray-300" : "text-gray-500"}><tr>
              <th className="text-left py-1">Part</th><th className="text-left">Paid on</th><th className="text-right">Amount</th><th className="text-left pl-3">Mode / ref</th><th className="text-left">By</th><th className="text-left">Approvals then</th>{me.admin && <th />}
            </tr></thead><tbody>
              {r.payments.map((p, i) => (
                <tr key={p.id} className="border-t border-gray-200/60">
                  <td className="py-1">{i + 1}</td><td>{formatDate(p.paidOn)}</td><td className="text-right whitespace-nowrap">{inr(p.amount)}</td>
                  <td className="pl-3">{p.mode} · {p.reference}{p.bankAccount ? ` · ${p.bankAccount}` : ""}</td><td>{p.recordedByName}</td>
                  <td><span className={`${chip} ${nChip(p.approvalsAtPayment, p.partnersAtPayment)}`}>{p.approvalsAtPayment} of {p.partnersAtPayment}</span></td>
                  {me.admin && <td><button onClick={() => void removePayment(p)} className="text-red-500 hover:underline">remove</button></td>}
                </tr>
              ))}
            </tbody></table></div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-4 text-sm">
          <div>
            <h3 className="font-semibold mb-1">Details</h3>
            <dl className="grid grid-cols-3 gap-y-1">
              {([["From project", r.projectName || "—"], ["To project", toProj(r) || "—"], ["Payment type", r.type], ["Vendor type", r.vendorType || "—"], ...(r.typeNotes ? [["Reason (Other)", r.typeNotes]] : []), ["Mode", r.paymentMode || "—"], ["Needed by", formatDate(r.neededBy, "—")], ["Priority", r.urgent ? "Urgent" : "Normal"],
                ["Fully approved", formatDateTime(r.fullyApprovedAt, "—")]] as [string, string][]).map(([k, v]) => <div key={k} className="contents"><dt className="text-gray-500">{k}</dt><dd className="col-span-2 break-words">{v}</dd></div>)}
            </dl>
            <div className="mt-3 space-y-1">
              {r.attachmentName ? <button onClick={() => void openAttachment()} className="text-blue-600 underline break-all text-left">📎 {r.attachmentName}</button> : <span className="text-gray-400">No attachment</span>}
              {r.billRemarks && <div className="text-xs mt-1 p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 break-words">No bill – remarks: {r.billRemarks}</div>}
              {!!r.invoices?.length && <div className="text-xs mt-1 p-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-900">🧾 Against invoice(s): {r.invoices.map((i) => `${i.invoiceNo} (${inr(i.amount)})`).join(", ")}</div>}
              {r.advance && <div className="text-xs mt-1 p-2 rounded-lg bg-purple-50 border border-purple-200 text-purple-900">Advance payment (no invoice yet)</div>}
              {canAttach && (
                <label className="block text-xs text-blue-600 cursor-pointer hover:underline">
                  <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.doc,.docx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
                  {r.attachmentName ? "Replace attachment" : "+ Add attachment"}
                </label>
              )}
            </div>
            {canCancel && <button disabled={busy} onClick={cancelRequest}
              className="mt-3 px-3 py-2 sm:py-1.5 text-xs rounded-lg border border-red-400 text-red-700 disabled:opacity-50">🚫 Cancel request</button>}
            {!isCancelled(r) && r.payments.length > 0 && me.admin && <p className="mt-3 text-xs text-gray-500">Payments are recorded on this request, so it can't be cancelled.</p>}
          </div>
          <div>
            <h3 className="font-semibold mb-1">History</h3>
            <ol className="space-y-1.5 border-l-2 border-gray-200 pl-3 max-h-72 overflow-y-auto">
              {(r.events || []).map((e, i) => (
                <li key={i}><span className="text-xs text-gray-500">{formatDateTime(e.at)}{e.by ? ` · ${e.by}` : ""}</span><div className={`break-words ${e.kind === "COMMENT" ? "italic" : ""}`}>{e.kind === "COMMENT" ? `💬 ${e.text}` : e.text}</div></li>
              ))}
            </ol>
            {!isCancelled(r) && (
              <div className="flex gap-2 mt-2">
                <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder={r.status === "QUERY" && isRequester ? "Reply to the question…" : "Add a comment…"} className={`${inp} flex-1 min-w-0 sm:py-1.5`} />
                <button disabled={busy || !comment.trim()} onClick={() => void act(async () => (await api.post<Req>(`/finance-approvals/${r.id}/comment`, { text: comment })).data, "Comment added")}
                  className="px-3 py-1.5 text-sm rounded-lg bg-gray-800 text-white disabled:opacity-40">Send</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- approvers set-up */

function TypesSetup({ onChanged, onError }: { onChanged: () => Promise<void>; onError: (e: string) => void }) {
  const [rows, setRows] = useState<TypeRow[] | null>(null);
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<TypeRow[]>("/finance-approvals/types").then((r) => setRows(r.data)).catch((e) => onError(errOf(e))); }, [onError]);
  const run = async (call: () => Promise<{ data: TypeRow[] }>) => {
    setBusy(true);
    try { setRows((await call()).data); await onChanged(); return true; }
    catch (e) { onError(errOf(e)); return false; }
    finally { setBusy(false); }
  };
  const add = async () => { if (name.trim() && await run(() => api.post("/finance-approvals/types", { name: name.trim() }))) setName(""); };
  const rename = async () => { if (edit && edit.name.trim() && await run(() => api.put(`/finance-approvals/types/${edit.id}`, { name: edit.name.trim() }))) setEdit(null); };
  const move = (i: number, d: number) => {
    if (!rows) return;
    const list = rows.filter((t) => !t.locked);
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    void run(() => api.put("/finance-approvals/types/order", { ids: list.map((t) => t.id) }));
  };
  if (!rows) return <div className="p-4 text-sm text-gray-500">Loading…</div>;
  const movable = rows.filter((t) => !t.locked);
  return (
    <section className="bg-white rounded-xl p-4 sm:p-5 shadow-sm space-y-4 max-w-3xl">
      <div>
        <h2 className="text-lg font-bold">Payment types</h2>
        <p className="text-xs text-gray-500">This is the Type list in Raise a request. Hidden types stay on old requests but can't be picked. A type can be deleted only if no request uses it. Renaming also renames it on requests already raised.</p>
      </div>
      <div className="flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="New type, e.g. Office Expenses"
          onKeyDown={(e) => { if (e.key === "Enter") void add(); }} className={inp} />
        <button onClick={() => void add()} disabled={busy || !name.trim()} className="px-4 rounded-lg bg-blue-600 text-white text-sm font-semibold whitespace-nowrap disabled:opacity-50">+ Add</button>
      </div>
      <ul className="divide-y border rounded-lg">
        {rows.map((t) => {
          const i = movable.findIndex((x) => x.id === t.id);
          return (
            <li key={t.id} className={`flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm ${t.active ? "" : "bg-gray-50 text-gray-400"}`}>
              {!t.locked && (
                <span className="flex flex-col -my-1">
                  <button onClick={() => move(i, -1)} disabled={busy || i === 0} className="text-sm leading-none px-2 py-0.5 disabled:opacity-20" title="Move up">▲</button>
                  <button onClick={() => move(i, 1)} disabled={busy || i === movable.length - 1} className="text-sm leading-none px-2 py-0.5 disabled:opacity-20" title="Move down">▼</button>
                </span>
              )}
              {edit?.id === t.id ? (
                <span className="flex gap-2 flex-1 min-w-[200px]">
                  <input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={40}
                    onKeyDown={(e) => { if (e.key === "Enter") void rename(); if (e.key === "Escape") setEdit(null); }} className="flex-1 border border-gray-300 rounded-lg px-2 py-1.5 text-base sm:text-sm" />
                  <button onClick={() => void rename()} disabled={busy} className="text-blue-600 font-semibold">Save</button>
                  <button onClick={() => setEdit(null)} className="text-gray-500">✕</button>
                </span>
              ) : (
                <span className="flex-1 min-w-[140px] font-medium">{t.name}{t.locked && <span className="ml-2 text-xs text-gray-400 font-normal">built in, always last</span>}{!t.active && <span className="ml-2 text-xs font-normal">(hidden)</span>}</span>
              )}
              <span className="text-xs text-gray-500 whitespace-nowrap">{t.used} request{t.used === 1 ? "" : "s"}</span>
              {!t.locked && edit?.id !== t.id && (
                <span className="flex gap-3 text-xs">
                  <button onClick={() => setEdit({ id: t.id, name: t.name })} disabled={busy} className="text-blue-600 hover:underline">Rename</button>
                  <button onClick={() => void run(() => api.put(`/finance-approvals/types/${t.id}`, { active: !t.active }))} disabled={busy} className="text-gray-700 hover:underline">{t.active ? "Hide" : "Show"}</button>
                  {t.used === 0 && <button onClick={() => { if (window.confirm(`Delete the type "${t.name}"?`)) void run(() => api.delete(`/finance-approvals/types/${t.id}`)); }} disabled={busy} className="text-red-600 hover:underline">Delete</button>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-gray-500">To let someone manage this list, tick <b>Finance Approval Types</b> for them in User Access Config. Admins can always manage it.</p>
    </section>
  );
}

function MembersSetup({ me, onSaved, onError }: { me: Me; onSaved: () => Promise<void>; onError: (e: string) => void }) {
  const [users, setUsers] = useState<{ id: number; email: string; firstName: string; lastName: string }[]>([]);
  const [rows, setRows] = useState<Member[]>(me.members.map((m) => ({ userId: m.userId, displayName: m.displayName, role: m.role })));
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.get("/users/simple").then((r) => setUsers(r.data)).catch((e) => onError(errOf(e))); }, [onError]);
  const update = (i: number, patch: Partial<Member>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = async () => {
    setSaving(true);
    try { await api.put("/finance-approvals/members", { members: rows }); await onSaved(); }
    catch (e) { onError(errOf(e)); }
    setSaving(false);
  };
  const section = (role: "PARTNER" | "ACCOUNTS", title: string, note: string) => (
    <div className="space-y-2">
      <h3 className="font-semibold">{title}</h3><p className="text-xs text-gray-500">{note}</p>
      {rows.map((r, i) => r.role !== role ? null : (
        <div key={i} className="flex flex-wrap gap-2 items-center">
          <select value={r.userId || ""} onChange={(e) => {
            const u = users.find((x) => x.id === Number(e.target.value));
            update(i, { userId: Number(e.target.value), displayName: r.displayName || (u ? `${u.firstName} ${u.lastName || ""}`.trim() : "") });
          }} className="border rounded-lg px-2 py-1.5 text-sm min-w-[240px]">
            <option value="">Choose user…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.firstName} {u.lastName} · {u.email}</option>)}
          </select>
          <input value={r.displayName} onChange={(e) => update(i, { displayName: e.target.value })} maxLength={80} placeholder="Name shown on the page" className="border rounded-lg px-2 py-1.5 text-sm" />
          <button onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="text-xs text-red-600 hover:underline">remove</button>
        </div>
      ))}
      <button onClick={() => setRows((rs) => [...rs, { userId: 0, displayName: "", role }])} className="text-sm text-blue-600 hover:underline">+ Add</button>
    </div>
  );
  return (
    <section className="bg-white rounded-xl p-5 shadow-sm space-y-5 max-w-3xl">
      {section("PARTNER", "Partners (approvers)", "Every new request goes to all of these people at once and needs all of their approvals. Changes apply to requests raised from now on.")}
      {section("ACCOUNTS", "Accounts team", "Records payments and sees every request. Gets the daily list of everything still open.")}
      <p className="text-xs text-gray-500">Also give the partners, the accounts team and anyone who should raise requests <b>Finance Payments Vs Approvals</b> in User Access Config, so the page shows in their menu.</p>
      <div className="flex justify-end"><button onClick={() => void save()} disabled={saving} className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 text-white disabled:opacity-50">{saving ? "Saving…" : "Save approvers"}</button></div>
    </section>
  );
}

const MIN_TABLE_H = 470;   // header + ~7 request rows + footer

/** Desktop table box that ends at the bottom of the screen, with its own vertical and horizontal scroll bars always visible. */
function FitTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number>();
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current; if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;      // where it sits with the page at the top
      // whatever sits below the box (page padding, footer) so the page itself does not need to scroll
      const below = Math.max(0, document.documentElement.scrollHeight - (top + el.offsetHeight));
      // the box ends at the bottom of the screen: its horizontal scroll bar is always in view, only the table scrolls
      // …but never shorter than about 7 rows: on a small screen the page scrolls a little instead of squeezing the table
      const next = Math.max(MIN_TABLE_H, Math.round(window.innerHeight - top - Math.min(below, 48) - 8));
      setH((h0) => (h0 === next ? h0 : next));
    };
    fit();
    window.addEventListener("resize", fit);
    const ro = new ResizeObserver(fit);           // banners / filters above the table can change height after loading
    ro.observe(document.body);
    return () => { window.removeEventListener("resize", fit); ro.disconnect(); };
  }, []);
  return (
    <div ref={ref} style={{ maxHeight: h }} className="hidden md:block bg-white rounded-xl shadow-sm overflow-auto always-scroll">
      {children}
    </div>
  );
}
