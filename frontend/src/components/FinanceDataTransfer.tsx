import { useEffect, useRef, useState } from "react";
import api from "../services/api";

/** Admin: export all Arcadia Financials data to Excel; on a test copy, replace it from such a file */
export default function FinanceDataTransfer({ onImported }: { onImported: () => void }) {
  const [importEnabled, setImportEnabled] = useState(false);
  const [busy, setBusy] = useState<"" | "export" | "import">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.get<{ importEnabled: boolean }>("/finance-approvals/data/info").then((r) => setImportEnabled(!!r.data.importEnabled)).catch(() => {});
  }, []);

  const errText = async (e: unknown) => {
    const d = (e as { response?: { data?: unknown } })?.response?.data;
    if (d instanceof Blob) { try { return JSON.parse(await d.text()).error; } catch { return "Failed"; } }
    return (d as { error?: string })?.error || "Failed";
  };

  const doExport = async () => {
    setBusy("export"); setMsg(null);
    try {
      const r = await api.get("/finance-approvals/data/export", { responseType: "blob" });
      const cd = String(r.headers["content-disposition"] || "");
      const name = /filename="?([^";]+)"?/.exec(cd)?.[1] || "Arcadia Financials Data.xlsx";
      const url = URL.createObjectURL(r.data as Blob);
      const a = document.createElement("a"); a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setMsg({ ok: true, text: `Downloaded ${name}` });
    } catch (e) { setMsg({ ok: false, text: await errText(e) }); }
    setBusy("");
  };

  const doImport = async (f: File) => {
    if (!window.confirm(`Replace ALL Arcadia Financials data on this test copy (requests, approvals, payments, invoices, receipts, vendors, payment types) with "${f.name}"?\n\nThe current data here is deleted. This cannot be undone.`)) return;
    setBusy("import"); setMsg(null);
    try {
      const fd = new FormData(); fd.append("file", f);
      const r = await api.post<{ tables: Record<string, number>; approversMatchedByName: number }>("/finance-approvals/data/import", fd);
      await api.post("/finance/legacy/resync").catch(() => {}); // refresh Arcadia Finance cost figures, where present
      const t = r.data.tables;
      setMsg({ ok: true, text: `Imported: ${t.finance_requests ?? 0} requests, ${t.finance_payments ?? 0} payments, ${t.finance_receipts ?? 0} receipts, ${t.finance_invoices ?? 0} invoices, ${t.finance_vendor_options ?? 0} vendors.` });
      onImported();
    } catch (e) { setMsg({ ok: false, text: await errText(e) }); }
    setBusy("");
  };

  return (
    <div className="bg-white rounded-xl shadow-sm p-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="font-semibold text-gray-700 mr-1">📦 Data (Admin)</span>
      <button onClick={doExport} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50 disabled:opacity-50">
        {busy === "export" ? "Exporting…" : "⬇ Export all to Excel"}</button>
      {importEnabled && <>
        <button onClick={() => fileRef.current?.click()} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-800 bg-amber-50 hover:bg-amber-100 disabled:opacity-50">
          {busy === "import" ? "Importing…" : "⬆ Import from Excel (test copy)"}</button>
        <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) doImport(f); }} />
      </>}
      {msg && <span className={msg.ok ? "text-green-700" : "text-red-700"}>{msg.text}</span>}
    </div>
  );
}
