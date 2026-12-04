import { useState, useEffect, useCallback, useRef } from "react";
import {
  employeeService,
  paySlipService,
  type EmployeeDto,
  type PaySlipDto,
  type CreateEmployeeRequest,
  type CreatePaySlipRequest,
  type EmployeeImportRow,
} from "../services/paySlipService";
import { formatDate as displayDate } from "../utils/date";
import { downloadXlsxBook, loadSheetJS } from "../utils/sheetjs";

/* ─────────── employee Excel export / import ─────────── */

type EmpKey = keyof CreateEmployeeRequest;
/** Column order of the export, which is also the import template */
const EMP_COLS: [EmpKey, string, "text" | "date" | "num"][] = [
  ["employeeId", "Employee ID", "text"], ["name", "Name", "text"], ["designation", "Designation", "text"],
  ["department", "Department", "text"], ["dateOfJoining", "Date of Joining", "date"], ["panNo", "PAN No", "text"],
  ["email", "Email", "text"], ["phone", "Phone", "text"], ["basicSalary", "Basic Salary", "num"], ["hra", "HRA", "num"],
  ["specialAllowances", "Special Allowances", "num"], ["pfPercentage", "PF %", "num"], ["esiPercentage", "ESI %", "num"],
  ["professionalTax", "Professional Tax", "num"],
];
const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9%]/g, "");
/** Header text in the file → field, so "Emp ID", "Basic", "PF%" etc. also work */
const EMP_HEADER: Record<string, EmpKey> = {
  ...Object.fromEntries(EMP_COLS.map(([k, label]) => [headerKey(label), k])),
  empid: "employeeId", employeecode: "employeeId", empcode: "employeeId", id: "employeeId", employeename: "name",
  doj: "dateOfJoining", dateofjoin: "dateOfJoining", joiningdate: "dateOfJoining", pan: "panNo", pannumber: "panNo",
  mobile: "phone", phoneno: "phone", mobileno: "phone", emailid: "email", basic: "basicSalary", splallow: "specialAllowances",
  specialallowance: "specialAllowances", pf: "pfPercentage", esi: "esiPercentage", pt: "professionalTax",
};

/** yyyy-mm-dd, dd/mm/yyyy or dd-mm-yyyy → yyyy-mm-dd; null if it isn't a real date */
function toIsoDate(v: string): string | null {
  let y: number, m: number, d: number;
  let x = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (x) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

interface ImportPreviewRow { line: number; row: EmployeeImportRow; status: "new" | "update" | "error"; problems: string[]; reactivate?: boolean }

async function exportEmployees(employees: EmployeeDto[], template = false) {
  const head = EMP_COLS.map(([, label]) => label);
  const body = template ? [] : employees.map((e) => EMP_COLS.map(([k, , t]) => {
    const v = e[k as keyof EmployeeDto] as unknown;
    if (v == null || v === "") return null;
    if (t === "num") return Number(v);
    if (t === "date") return displayDate(String(v));
    return String(v);
  }));
  const notes = [
    ["How to import"],
    ["Fill one row per employee on the Employees sheet, keeping the column headings."],
    ["Rows are matched on Employee ID: a new ID adds the employee, an existing ID updates that employee."],
    ["A blank cell keeps the value already saved, so you can fill only the columns you want to change."],
    ["Date of Joining: dd/mm/yyyy. Salary columns are monthly amounts in rupees; PF % and ESI % are percentages."],
    ["Name is required for new employees. Deactivated employees in the file are made active again."],
  ];
  await downloadXlsxBook(template ? "Employees_Import_Template.xlsx" : `Employees_${new Date().toISOString().slice(0, 10)}.xlsx`,
    [{ name: "Employees", rows: [head, ...body] }, { name: "How to import", rows: notes }]);
}

async function readEmployeeFile(file: File, existing: { employeeId: string; active: boolean }[]): Promise<ImportPreviewRow[]> {
  const XLSX = await loadSheetJS();
  // Raw cell values: a real Excel date stays a day number, read below without any time-zone shift
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheetName = wb.SheetNames.find((n: string) => /employee/i.test(n)) || wb.SheetNames[0];
  const raw: Record<string, unknown>[] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "", raw: true });
  if (!raw.length) throw new Error("No rows found in the first sheet");
  const cols = Object.keys(raw[0]);
  const map = new Map<string, EmpKey>();
  cols.forEach((c) => { const k = EMP_HEADER[headerKey(c)]; if (k) map.set(c, k); });
  if (![...map.values()].includes("employeeId")) throw new Error("Couldn't find an \"Employee ID\" column. Use Template to get the right headings.");
  const types = Object.fromEntries(EMP_COLS.map(([k, , t]) => [k, t]));
  const known = new Map(existing.map((e) => [e.employeeId.trim().toLowerCase(), e.active]));
  const seen = new Set<string>();
  const out: ImportPreviewRow[] = [];
  raw.forEach((r, i) => {
    const row: EmployeeImportRow = { employeeId: "" };
    const problems: string[] = [];
    map.forEach((k, col) => {
      const cell = r[col];
      if (types[k] === "date" && typeof cell === "number") {
        const p = XLSX.SSF.parse_date_code(cell);
        if (p && p.y > 1900) { row.dateOfJoining = `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; return; }
      }
      const v = String(cell ?? "").trim();
      if (!v) return;
      if (types[k] === "num") {
        const n = Number(v.replace(/[₹,\s%]/g, ""));
        if (Number.isFinite(n) && n >= 0) (row as Record<string, unknown>)[k] = n;
        else problems.push(`${EMP_COLS.find((c) => c[0] === k)![1]} "${v}" is not a number`);
      } else if (types[k] === "date") {
        const d = toIsoDate(v);
        if (d) row.dateOfJoining = d; else problems.push(`Date of Joining "${v}" is not a date (use dd/mm/yyyy)`);
      } else (row as Record<string, unknown>)[k] = v;
    });
    if (Object.keys(row).length === 1 && !row.employeeId) return;   // blank line
    const id = row.employeeId.trim().toLowerCase();
    if (!id) problems.push("Employee ID is missing");
    else if (seen.has(id)) problems.push("Employee ID appears more than once in the file");
    seen.add(id);
    const isNew = !known.has(id);
    if (isNew && !row.name) problems.push("Name is required for a new employee");
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) problems.push(`Email "${row.email}" doesn't look right`);
    out.push({ line: i + 2, row, status: problems.length ? "error" : isNew ? "new" : "update", problems, reactivate: known.get(id) === false });
  });
  if (!out.length) throw new Error("No employee rows found in the file");
  return out;
}

/* ─────────── number → Indian words helper ─────────── */
function numberToIndianWords(n: number): string {
  if (n === 0) return "Zero";
  const ones = ["","One","Two","Three","Four","Five","Six","Seven","Eight","Nine",
    "Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  const convert = (num: number): string => {
    if (num === 0) return "";
    if (num < 20) return ones[num] + " ";
    if (num < 100) return tens[Math.floor(num / 10)] + " " + convert(num % 10);
    return ones[Math.floor(num / 100)] + " Hundred " + convert(num % 100);
  };
  const abs = Math.abs(Math.floor(n));
  let result = "";
  if (abs >= 10000000) { result += convert(Math.floor(abs / 10000000)) + "Crore "; }
  const rem1 = abs % 10000000;
  if (rem1 >= 100000) { result += convert(Math.floor(rem1 / 100000)) + "Lakh "; }
  const rem2 = rem1 % 100000;
  if (rem2 >= 1000) { result += convert(Math.floor(rem2 / 1000)) + "Thousand "; }
  const rem3 = rem2 % 1000;
  result += convert(rem3);
  return result.trim() + " only.";
}

/* ─────────── format helpers ─────────── */
const fmt = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthLabel = (m: string) => {
  if (!m) return "";
  const [y, mo] = m.split("-");
  const months = ["","JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
  return `${months[parseInt(mo)]} - ${y}`;
};

/** Server error text (the API returns { error }) or a fallback */
function errMsg(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: string } } };
  return e?.response?.data?.error || (err instanceof Error ? err.message : fallback);
}

const MON_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/** Pay month choices: Jan of last year to Dec of this year, as "2026-Jan" labels with "2026-01" values */
function payMonthOptions(): { value: string; label: string }[] {
  const y = new Date().getFullYear();
  const out: { value: string; label: string }[] = [];
  for (const yr of [y - 1, y]) {
    MON_SHORT.forEach((m, i) => out.push({ value: `${yr}-${String(i + 1).padStart(2, "0")}`, label: `${yr}-${m}` }));
  }
  return out;
}

/** Number of days in a "YYYY-MM" month (28–31) */
function daysInMonth(payMonth: string): number {
  const [y, m] = payMonth.split("-").map(Number);
  return y && m ? new Date(y, m, 0).getDate() : 30;
}

/** Loss of pay for the leave days: gross ÷ working days × leaves, rounded to the rupee */
function calcLop(gross: number, workingDays: number, leaves: number): number {
  if (!workingDays || !leaves || leaves <= 0) return 0;
  return Math.round((gross / workingDays) * leaves);
}

async function downloadPaySlipPdf(slip: { id: number; employeeName: string; payMonth: string }) {
  const blob = await paySlipService.pdf(slip.id);
  const [yr, mo] = slip.payMonth.split("-");
  const months = ["","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `PaySlip_${slip.employeeName.replace(/[^A-Za-z0-9]+/g, "_")}_${months[parseInt(mo)] || mo}_${yr}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ─────────── Letterhead logo ───────────
   Embedded as a data URL so it is already in the page when the print dialog opens. */
let logoSrc = `${window.location.origin}/arcadia-logo.png`;
fetch("/arcadia-logo.png")
  .then((r) => (r.ok ? r.blob() : Promise.reject()))
  .then((b) => new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(b); }))
  .then((d) => { logoSrc = d; })
  .catch(() => { /* keep the URL */ });

/* ─────────── Print via hidden iframe ─────────── */
function printViaIframe(html: string, filename?: string) {
  if (filename) {
    html = html.replace(/<title>[^<]*<\/title>/, `<title>${filename}</title>`);
  }
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-9999px";
  iframe.style.top = "-9999px";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "none";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();
  // Wait for styles to load before printing
  iframe.onload = () => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => document.body.removeChild(iframe), 1000);
  };
  // Fallback if onload already fired (some browsers)
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch { /* already printing */ }
  }, 500);
}

/* ═══════════════════════════════════════════════════════════════
   TABS
   ═══════════════════════════════════════════════════════════════ */
type Tab = "employees" | "generate" | "history";

export default function PaySlipPage() {
  const [tab, setTab] = useState<Tab>("generate");
  const [toast, setToast] = useState<string | null>(null);

  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), msg.length > 60 ? 7000 : 3500);
  }, []);
  const isError = !!toast && /fail|can't|cannot|not |no email|invalid|error/i.test(toast);

  return (
    <div className="space-y-4">
      {toast && (
        <div onClick={() => setToast(null)}
          className={`fixed top-4 right-4 z-[100] ${isError ? "bg-red-600" : "bg-green-600"} text-white px-5 py-3 rounded-lg shadow-lg text-sm font-medium max-w-md cursor-pointer`}>
          {toast}
        </div>
      )}

      <h1 className="text-2xl font-bold text-arcadia-800">Pay Slips</h1>

      {/* Tab bar */}
      <div className="flex border-b border-gray-200">
        {([
          ["employees", "Employee Master"],
          ["generate", "Generate Pay Slip"],
          ["history", "Pay Slip History"],
        ] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition ${
              tab === key
                ? "border-arcadia-600 text-arcadia-700"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "employees" && <EmployeeMasterTab showToast={showToast} />}
      {tab === "generate" && <GeneratePaySlipTab showToast={showToast} />}
      {tab === "history" && <PaySlipHistoryTab showToast={showToast} />}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   EMPLOYEE MASTER TAB
   ═══════════════════════════════════════════════════════════════ */
function EmployeeMasterTab({ showToast }: { showToast: (m: string) => void }) {
  const [employees, setEmployees] = useState<EmployeeDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);

  const blank: CreateEmployeeRequest = {
    employeeId: "", name: "", designation: "", department: "",
    dateOfJoining: "", panNo: "", email: "", phone: "",
    basicSalary: 0, hra: 0, specialAllowances: 0,
    pfPercentage: 0, esiPercentage: 0, professionalTax: 0,
  };
  const [form, setForm] = useState<CreateEmployeeRequest>(blank);
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ file: string; rows: ImportPreviewRow[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");

  const onFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    setImportError("");
    try { setPreview({ file: file.name, rows: await readEmployeeFile(file, await employeeService.allIds()) }); }
    catch (e) { setImportError(e instanceof Error ? e.message : "Could not read the file"); setPreview({ file: file.name, rows: [] }); }
  };
  const doImport = async () => {
    if (!preview) return;
    setImporting(true);
    setImportError("");
    try {
      const r = await employeeService.importAll(preview.rows.map((p) => p.row));
      setPreview(null);
      showToast(`Imported: ${r.created} added, ${r.updated} updated`);
      load();
    } catch (e: any) {
      setImportError(e?.response?.data?.error || e?.message || "Import failed");
    }
    setImporting(false);
  };

  const load = useCallback(async () => {
    try {
      setEmployees(await employeeService.getAll());
    } catch { /* */ }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSave = async () => {
    if (!form.employeeId || !form.name) return;
    try {
      if (editId) {
        await employeeService.update(editId, form);
        showToast("Employee updated");
      } else {
        await employeeService.create(form);
        showToast("Employee added");
      }
      setShowForm(false);
      setEditId(null);
      setForm(blank);
      load();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save";
      showToast(msg);
    }
  };

  const handleEdit = (emp: EmployeeDto) => {
    setForm({
      employeeId: emp.employeeId, name: emp.name, designation: emp.designation,
      department: emp.department, dateOfJoining: emp.dateOfJoining, panNo: emp.panNo,
      email: emp.email, phone: emp.phone, basicSalary: emp.basicSalary, hra: emp.hra,
      specialAllowances: emp.specialAllowances, pfPercentage: emp.pfPercentage,
      esiPercentage: emp.esiPercentage, professionalTax: emp.professionalTax,
    });
    setEditId(emp.id);
    setShowForm(true);
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Deactivate this employee?")) return;
    await employeeService.delete(id);
    showToast("Employee deactivated");
    load();
  };

  const set = (k: keyof CreateEmployeeRequest, v: string | number) =>
    setForm((f) => ({ ...f, [k]: v }));

  if (loading) return <div className="text-gray-500 py-8 text-center">Loading...</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <p className="text-sm text-gray-500 mr-auto">{employees.length} employees</p>
        <button onClick={() => void exportEmployees(employees)} disabled={!employees.length}
          className="px-3 py-2 border border-green-600 text-green-700 text-sm rounded-lg hover:bg-green-50 disabled:opacity-40">⬇ Export Excel</button>
        <button onClick={() => fileRef.current?.click()}
          className="px-3 py-2 border border-arcadia-600 text-arcadia-700 text-sm rounded-lg hover:bg-arcadia-50">⬆ Import Excel</button>
        <button onClick={() => void exportEmployees([], true)} className="px-2 py-2 text-sm text-blue-600 hover:underline">Template</button>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        <button
          onClick={() => { setForm(blank); setEditId(null); setShowForm(true); }}
          className="px-4 py-2 bg-arcadia-600 text-white text-sm rounded-lg hover:bg-arcadia-700"
        >
          + Add Employee
        </button>
      </div>

      {/* Import preview */}
      {preview && (() => {
        const counts = { new: 0, update: 0, error: 0 };
        preview.rows.forEach((r) => counts[r.status]++);
        return (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-2 sm:p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col">
              <div className="p-4 sm:p-5 border-b space-y-1">
                <h2 className="text-lg font-bold text-arcadia-800">Import employees</h2>
                <p className="text-xs text-gray-500 break-all">{preview.file}</p>
                {preview.rows.length > 0 && (
                  <p className="text-sm">
                    <span className="text-green-700 font-semibold">{counts.new} new</span> ·{" "}
                    <span className="text-blue-700 font-semibold">{counts.update} to update</span>
                    {counts.error > 0 && <> · <span className="text-red-700 font-semibold">{counts.error} with problems</span></>}
                    <span className="text-gray-500"> · blank cells keep the saved value</span>
                  </p>
                )}
              </div>
              <div className="overflow-auto flex-1 p-2 sm:p-4">
                {importError && <div className="mb-3 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{importError}</div>}
                {preview.rows.length > 0 && (
                  <table className="w-full text-sm">
                    <thead className="bg-arcadia-50 text-xs text-arcadia-700 sticky top-0">
                      <tr>{["Row", "Status", "Emp ID", "Name", "Designation", "Basic", "HRA", "Spl. Allow"].map((h) => <th key={h} className="px-2 py-1.5 text-left">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((p) => [
                        <tr key={p.line} className={`align-top ${p.status === "error" ? "bg-red-50" : "border-b"}`}>
                          <td className="px-2 py-1.5 text-gray-500">{p.line}</td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {p.status === "new" && <span className="text-green-700 font-medium">New</span>}
                            {p.status === "update" && <span className="text-blue-700 font-medium">{p.reactivate ? "Update + re-activate" : "Update"}</span>}
                            {p.status === "error" && <span className="text-red-700 font-medium">Problem</span>}
                          </td>
                          <td className="px-2 py-1.5 font-medium">{p.row.employeeId}</td>
                          <td className="px-2 py-1.5">{p.row.name ?? <span className="text-gray-400">—</span>}</td>
                          <td className="px-2 py-1.5">{p.row.designation ?? ""}</td>
                          <td className="px-2 py-1.5 text-right">{p.row.basicSalary != null ? fmt(p.row.basicSalary) : ""}</td>
                          <td className="px-2 py-1.5 text-right">{p.row.hra != null ? fmt(p.row.hra) : ""}</td>
                          <td className="px-2 py-1.5 text-right">{p.row.specialAllowances != null ? fmt(p.row.specialAllowances) : ""}</td>
                        </tr>,
                        p.status === "error" && (
                          <tr key={`${p.line}-why`} className="bg-red-50 border-b">
                            <td />
                            <td colSpan={7} className="px-2 pb-2 text-xs text-red-700">{p.problems.join(" · ")}</td>
                          </tr>
                        ),
                      ])}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="p-3 sm:p-4 border-t flex flex-wrap justify-end items-center gap-3">
                {counts.error > 0 && <span className="text-xs text-red-700 mr-auto">Fix the rows marked in red in the file and import again.</span>}
                <button onClick={() => { setPreview(null); setImportError(""); }} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                <button onClick={() => void doImport()} disabled={importing || counts.error > 0 || preview.rows.length === 0}
                  className="px-4 py-2 bg-arcadia-600 text-white text-sm rounded-lg hover:bg-arcadia-700 disabled:opacity-50">
                  {importing ? "Importing…" : `Import ${counts.new + counts.update} employee${counts.new + counts.update === 1 ? "" : "s"}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Form modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <h2 className="text-lg font-bold text-arcadia-800">{editId ? "Edit" : "Add"} Employee</h2>
            <div className="grid grid-cols-2 gap-3">
              {([
                ["employeeId", "Employee ID", "text"],
                ["name", "Name", "text"],
                ["designation", "Designation", "text"],
                ["department", "Department", "text"],
                ["dateOfJoining", "Date of Joining", "date"],
                ["panNo", "PAN No", "text"],
                ["email", "Email", "email"],
                ["phone", "Phone", "text"],
              ] as [keyof CreateEmployeeRequest, string, string][]).map(([k, label, type]) => (
                <div key={k}>
                  <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
                  <input
                    type={type}
                    value={(form[k] as string) || ""}
                    onChange={(e) => set(k, e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              ))}
            </div>
            <h3 className="text-sm font-semibold text-gray-700 pt-2">Salary Components (Monthly)</h3>
            <div className="grid grid-cols-3 gap-3">
              {([
                ["basicSalary", "Basic Salary"],
                ["hra", "HRA"],
                ["specialAllowances", "Special Allowances"],
                ["pfPercentage", "PF %"],
                ["esiPercentage", "ESI %"],
                ["professionalTax", "Professional Tax"],
              ] as [keyof CreateEmployeeRequest, string][]).map(([k, label]) => (
                <div key={k}>
                  <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
                  <input
                    type="number"
                    value={(form[k] as number) || ""}
                    onChange={(e) => set(k, parseFloat(e.target.value) || 0)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button onClick={() => { setShowForm(false); setEditId(null); }} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
              <button onClick={handleSave} className="px-4 py-2 bg-arcadia-600 text-white text-sm rounded-lg hover:bg-arcadia-700">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm border border-gray-200">
          <thead className="bg-arcadia-50">
            <tr>
              {["Emp ID", "Name", "Designation", "Department", "Email", "Basic", "HRA", "Spl. Allow", "Actions"].map((h) => (
                <th key={h} className="px-3 py-2 text-left text-xs font-semibold text-arcadia-700 border-b">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {employees.map((e) => (
              <tr key={e.id} className="border-b hover:bg-gray-50">
                <td className="px-3 py-2 font-medium">{e.employeeId}</td>
                <td className="px-3 py-2">{e.name}</td>
                <td className="px-3 py-2">{e.designation}</td>
                <td className="px-3 py-2">{e.department}</td>
                <td className="px-3 py-2 text-xs">{e.email}</td>
                <td className="px-3 py-2 text-right">{fmt(e.basicSalary)}</td>
                <td className="px-3 py-2 text-right">{fmt(e.hra)}</td>
                <td className="px-3 py-2 text-right">{fmt(e.specialAllowances)}</td>
                <td className="px-3 py-2">
                  <div className="flex gap-2">
                    <button onClick={() => handleEdit(e)} className="text-blue-600 hover:underline text-xs">Edit</button>
                    <button onClick={() => handleDelete(e.id)} className="text-red-600 hover:underline text-xs">Delete</button>
                  </div>
                </td>
              </tr>
            ))}
            {employees.length === 0 && (
              <tr><td colSpan={9} className="text-center py-8 text-gray-400">No employees. Click "Add Employee" to start.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   GENERATE PAY SLIP TAB
   ═══════════════════════════════════════════════════════════════ */
function GeneratePaySlipTab({ showToast }: { showToast: (m: string) => void }) {
  const [employees, setEmployees] = useState<EmployeeDto[]>([]);
  const [selectedEmpId, setSelectedEmpId] = useState("");
  const [payMonth, setPayMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const monthOptions = payMonthOptions();
  // Working days = number of days in the selected month, set automatically
  const workingDays = daysInMonth(payMonth);
  const [paidDate, setPaidDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [basic, setBasic] = useState(0);
  const [hra, setHra] = useState(0);
  const [splAllow, setSplAllow] = useState(0);
  const [pf, setPf] = useState(0);
  const [esiAmt, setEsiAmt] = useState(0);
  const [profTax, setProfTax] = useState(0);
  const [tds, setTds] = useState(0);
  const [advances, setAdvances] = useState(0);
  const [leaves, setLeaves] = useState(0);
  const [lop, setLop] = useState(0);
  const [lopEdited, setLopEdited] = useState(false); // typed by hand: stop auto-calculating
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(null); // saved slip for this employee + month

  useEffect(() => {
    employeeService.getAll().then(setEmployees).catch(() => {});
  }, []);

  const selectedEmp = employees.find((e) => e.employeeId === selectedEmpId);

  // Auto-fill salary when employee selected
  useEffect(() => {
    if (selectedEmp) {
      setBasic(selectedEmp.basicSalary || 0);
      setHra(selectedEmp.hra || 0);
      setSplAllow(selectedEmp.specialAllowances || 0);
      const gross = (selectedEmp.basicSalary || 0) + (selectedEmp.hra || 0) + (selectedEmp.specialAllowances || 0);
      setPf(selectedEmp.pfPercentage > 0 ? Math.round((selectedEmp.basicSalary * selectedEmp.pfPercentage) / 100) : 0);
      setEsiAmt(selectedEmp.esiPercentage > 0 ? Math.round((gross * selectedEmp.esiPercentage) / 100) : 0);
      setProfTax(selectedEmp.professionalTax || 0);
      setTds(0);
      setAdvances(0);
      setLeaves(0);
      setLop(0);
      setLopEdited(false);
    }
  }, [selectedEmp]);

  // A different employee or month is a different pay slip
  useEffect(() => { setSavedId(null); }, [selectedEmpId, payMonth]);

  const gross = basic + hra + splAllow;
  // LOP follows gross ÷ working days × leaves until it is typed by hand
  useEffect(() => {
    if (!lopEdited) setLop(calcLop(gross, workingDays, leaves));
  }, [gross, workingDays, leaves, lopEdited]);

  const totalDed = pf + esiAmt + profTax + tds + advances + lop;
  const net = gross - totalDed;
  const leavesError = leaves < 0 ? "Can't be negative" : leaves > workingDays ? "More than the working days" : "";
  const empEmail = selectedEmp?.email?.trim() || "";

  /** Saves the slip (updates it if already saved for this employee + month) and returns it */
  const save = async () => {
    const req: CreatePaySlipRequest = {
      employeeId: selectedEmpId, payMonth, workingDays, paidDate,
      noOfLeaves: leaves, lossOfPay: lop,
      basic, hra, specialAllowances: splAllow,
      providentFund: pf, esi: esiAmt, professionalTax: profTax, tds, advances,
    };
    const slip = savedId ? await paySlipService.update(savedId, req) : await paySlipService.create(req);
    setSavedId(slip.id);
    return slip;
  };

  const handleGenerate = async () => {
    if (!selectedEmpId || !payMonth) { showToast("Select employee and month"); return; }
    if (leavesError) { showToast(`No. of Leaves: ${leavesError.toLowerCase()}`); return; }
    setSaving(true);
    try {
      const wasSaved = !!savedId;
      await save();
      showToast(wasSaved ? "Pay Slip updated" : "Pay Slip generated successfully!");
    } catch (err: unknown) {
      showToast(errMsg(err, "Failed to generate"));
    }
    setSaving(false);
  };

  const handleSendMail = async () => {
    if (!selectedEmp) return;
    if (!empEmail) { showToast(`No email is set for ${selectedEmp.name}. Add it in Employee Master → Edit.`); return; }
    if (leavesError) { showToast(`No. of Leaves: ${leavesError.toLowerCase()}`); return; }
    if (!confirm(`Save this pay slip and email it as a PDF to ${empEmail}?`)) return;
    setSending(true);
    try {
      const slip = await save();
      const r = await paySlipService.sendEmail(slip.id);
      showToast(`Pay slip PDF emailed to ${r.sentTo}`);
    } catch (err: unknown) {
      showToast(errMsg(err, "Failed to send email"));
    }
    setSending(false);
  };

  const handlePrintPreview = () => {
    if (!selectedEmp) return;
    const html = buildPaySlipHtml({
      employeeName: selectedEmp.name, employeeId: selectedEmpId,
      designation: selectedEmp.designation, department: selectedEmp.department,
      dateOfJoining: selectedEmp.dateOfJoining, panNo: selectedEmp.panNo,
      payMonth, workingDays, paidDate, noOfLeaves: leaves, lossOfPay: lop,
      basic, hra, specialAllowances: splAllow, grossSalary: gross,
      providentFund: pf, esi: esiAmt, professionalTax: profTax, tds, advances,
      totalDeductions: totalDed, netSalary: net,
      netSalaryInWords: numberToIndianWords(net),
    });
    const empName = selectedEmp.name.replace(/\s+/g, "_");
    const [yr, mo] = payMonth.split("-");
    const months = ["","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    printViaIframe(html, `${empName}_${months[parseInt(mo)]}_${yr}`);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Employee & Month */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-gray-600 mb-1">Select Employee *</label>
          <select
            value={selectedEmpId}
            onChange={(e) => setSelectedEmpId(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            <option value="">-- Select --</option>
            {employees.map((e) => (
              <option key={e.id} value={e.employeeId}>{e.employeeId} - {e.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Pay Month *</label>
          <select value={payMonth} onChange={(e) => setPayMonth(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white">
            {monthOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Working Days</label>
          <input type="number" value={workingDays} readOnly tabIndex={-1}
            title="Set automatically from the number of days in the pay month"
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-gray-100 text-gray-700 cursor-not-allowed" />
          <p className="text-[11px] text-gray-500 mt-0.5">Days in {monthOptions.find((o) => o.value === payMonth)?.label ?? payMonth}</p>
          <label className="block text-xs font-medium text-gray-600 mb-1 mt-3">No. of Leaves</label>
          <input type="number" min={0} step={0.5} value={leaves || ""} placeholder="0"
            onChange={(e) => setLeaves(parseFloat(e.target.value) || 0)}
            className={`w-full border rounded-lg px-3 py-2 text-sm ${leavesError ? "border-red-400" : "border-gray-300"}`} />
          {leavesError
            ? <p className="text-[11px] text-red-600 mt-0.5">{leavesError}</p>
            : <p className="text-[11px] text-gray-500 mt-0.5">Paid days: {workingDays - leaves}</p>}
        </div>
      </div>

      {selectedEmp && (
        <>
          {/* Employee Info */}
          <div className="bg-gray-50 rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div><span className="text-gray-500">Name:</span> <strong>{selectedEmp.name}</strong></div>
            <div><span className="text-gray-500">Designation:</span> {selectedEmp.designation}</div>
            <div><span className="text-gray-500">Department:</span> {selectedEmp.department}</div>
            <div><span className="text-gray-500">PAN:</span> {selectedEmp.panNo}</div>
          </div>

          {/* Earnings & Deductions side by side */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {/* Earnings */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-green-700 border-b border-green-200 pb-1">Earnings</h3>
              {([
                ["Basic", basic, setBasic],
                ["HRA", hra, setHra],
                ["Special Allowances", splAllow, setSplAllow],
              ] as [string, number, (v: number) => void][]).map(([label, val, setter]) => (
                <div key={label} className="flex items-center justify-between">
                  <label className="text-sm text-gray-600">{label}</label>
                  <input type="number" value={val || ""} onChange={(e) => setter(parseFloat(e.target.value) || 0)}
                    className="w-40 border border-gray-300 rounded px-3 py-1.5 text-sm text-right" />
                </div>
              ))}
              <div className="flex items-center justify-between font-bold text-green-800 border-t border-green-200 pt-2">
                <span>GROSS SALARY</span>
                <span>{fmt(gross)}</span>
              </div>
            </div>

            {/* Deductions */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-red-700 border-b border-red-200 pb-1">Deductions</h3>
              {([
                ["Provident Fund", pf, setPf],
                ["ESI", esiAmt, setEsiAmt],
                ["Professional Tax", profTax, setProfTax],
                ["TDS on Salary", tds, setTds],
                ["Advances", advances, setAdvances],
              ] as [string, number, (v: number) => void][]).map(([label, val, setter]) => (
                <div key={label} className="flex items-center justify-between">
                  <label className="text-sm text-gray-600">{label}</label>
                  <input type="number" value={val || ""} onChange={(e) => setter(parseFloat(e.target.value) || 0)}
                    className="w-40 border border-gray-300 rounded px-3 py-1.5 text-sm text-right" />
                </div>
              ))}
              <div className="flex items-center justify-between">
                <div>
                  <label className="text-sm text-gray-600">Loss Of Pay (LOP)</label>
                  <p className="text-[11px] text-gray-400">
                    {lopEdited
                      ? <button type="button" onClick={() => setLopEdited(false)} className="text-blue-600 hover:underline">↺ Auto-calculate</button>
                      : leaves > 0 && workingDays > 0
                        ? `${fmt(gross)} ÷ ${workingDays} days × ${leaves} leave${leaves === 1 ? "" : "s"}`
                        : "Gross ÷ working days × leaves"}
                  </p>
                </div>
                <input type="number" value={lop || ""} onChange={(e) => { setLopEdited(true); setLop(parseFloat(e.target.value) || 0); }}
                  className="w-40 border border-gray-300 rounded px-3 py-1.5 text-sm text-right" />
              </div>
              <div className="flex items-center justify-between font-bold text-red-800 border-t border-red-200 pt-2">
                <span>TOTAL DEDUCTIONS</span>
                <span>{fmt(totalDed)}</span>
              </div>
            </div>
          </div>

          {/* Net Salary */}
          <div className="bg-arcadia-50 rounded-lg p-4 flex flex-col sm:flex-row justify-between items-center gap-2">
            <div>
              <span className="text-lg font-bold text-arcadia-800">NET SALARY: {fmt(net)}</span>
              <p className="text-xs text-gray-500">Gross Salary {fmt(gross)} − Total Deductions {fmt(totalDed)}</p>
              <p className="text-xs text-gray-500 mt-0.5">Rupees In Words: {numberToIndianWords(net)}</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Paid Date</label>
              <input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)}
                className="border border-gray-300 rounded px-3 py-1.5 text-sm" />
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex gap-3 justify-end">
            <button onClick={handlePrintPreview}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              Print / Save PDF
            </button>
            <button onClick={handleGenerate} disabled={saving || sending}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-arcadia-600 hover:bg-arcadia-700 text-white rounded-lg disabled:opacity-50">
              {saving ? "Saving..." : savedId ? "Update Pay Slip" : "Save Pay Slip"}
            </button>
            <button onClick={handleSendMail} disabled={saving || sending}
              title={empEmail ? `Email the pay slip PDF to ${empEmail}` : "No email set for this employee"}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-purple-600 hover:bg-purple-700 text-white rounded-lg disabled:opacity-50">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              {sending ? "Sending..." : "Send Mail"}
            </button>
          </div>
          <p className="text-xs text-right -mt-3 text-gray-500">
            {empEmail
              ? <>Send Mail saves the pay slip and emails it as a PDF to <strong>{empEmail}</strong></>
              : <span className="text-red-600">No email set for {selectedEmp.name}: add it in Employee Master → Edit to use Send Mail.</span>}
          </p>
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   PAY SLIP HISTORY TAB
   ═══════════════════════════════════════════════════════════════ */
function PaySlipHistoryTab({ showToast }: { showToast: (m: string) => void }) {
  const [slips, setSlips] = useState<PaySlipDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterMonth, setFilterMonth] = useState("");
  const [sendingId, setSendingId] = useState<number | null>(null);
  const [emailModal, setEmailModal] = useState<{ id: number; email: string; name: string } | null>(null);
  const [employees, setEmployees] = useState<EmployeeDto[]>([]);

  useEffect(() => { employeeService.getAll().then(setEmployees).catch(() => {}); }, []);
  const configuredEmail = (empId: string) => employees.find((e) => e.employeeId === empId)?.email?.trim() || "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = filterMonth
        ? await paySlipService.getByMonth(filterMonth)
        : await paySlipService.getAll();
      setSlips(data);
    } catch { /* */ }
    setLoading(false);
  }, [filterMonth]);

  useEffect(() => { load(); }, [load]);

  const handlePrint = (slip: PaySlipDto) => {
    const html = buildPaySlipHtml(slip);
    const empName = slip.employeeName.replace(/\s+/g, "_");
    const [yr, mo] = slip.payMonth.split("-");
    const months = ["","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    printViaIframe(html, `${empName}_${months[parseInt(mo)]}_${yr}`);
  };

  const handleSendEmail = async () => {
    if (!emailModal) return;
    setSendingId(emailModal.id);
    try {
      const r = await paySlipService.sendEmail(emailModal.id, emailModal.email.trim() || undefined);
      showToast(`Pay slip PDF emailed to ${r.sentTo}`);
      setEmailModal(null);
      load();
    } catch (err: unknown) {
      showToast(errMsg(err, "Failed to send email"));
    }
    setSendingId(null);
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Delete this pay slip?")) return;
    try {
      await paySlipService.delete(id);
      showToast("Deleted");
      load();
    } catch { showToast("Failed to delete"); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Filter by Month</label>
          <input type="month" value={filterMonth} onChange={(e) => setFilterMonth(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
        </div>
        {filterMonth && (
          <button onClick={() => setFilterMonth("")} className="mt-5 text-sm text-blue-600 hover:underline">Clear</button>
        )}
        <p className="mt-5 text-sm text-gray-500 ml-auto">{slips.length} records</p>
      </div>

      {/* Email modal */}
      {emailModal && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-arcadia-800">Send Pay Slip via Email</h3>
            <p className="text-sm text-gray-600">The pay slip of <strong>{emailModal.name}</strong> goes as a PDF attachment.</p>
            <div>
              <label className="block text-sm text-gray-600 mb-1">Employee Email</label>
              <input type="email" value={emailModal.email}
                onChange={(e) => setEmailModal({ ...emailModal, email: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            </div>
            <div className="flex justify-end gap-3">
              <button onClick={() => setEmailModal(null)} className="px-4 py-2 text-sm text-gray-600">Cancel</button>
              <button onClick={handleSendEmail} disabled={sendingId !== null}
                className="px-4 py-2 bg-arcadia-600 text-white text-sm rounded-lg hover:bg-arcadia-700 disabled:opacity-50">
                {sendingId !== null ? "Sending..." : "Send Email"}
              </button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-center py-8 text-gray-500">Loading...</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border border-gray-200">
            <thead className="bg-arcadia-50">
              <tr>
                {["Month", "Emp ID", "Name", "Gross", "Deductions", "Net Salary", "Status", "Actions"].map((h) => (
                  <th key={h} className="px-3 py-2 text-left text-xs font-semibold text-arcadia-700 border-b">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slips.map((s) => (
                <tr key={s.id} className="border-b hover:bg-gray-50">
                  <td className="px-3 py-2 font-medium">{monthLabel(s.payMonth)}</td>
                  <td className="px-3 py-2">{s.employeeId}</td>
                  <td className="px-3 py-2">{s.employeeName}</td>
                  <td className="px-3 py-2 text-right">{fmt(s.grossSalary)}</td>
                  <td className="px-3 py-2 text-right text-red-600">{fmt(s.totalDeductions)}</td>
                  <td className="px-3 py-2 text-right font-bold text-green-700">{fmt(s.netSalary)}</td>
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      s.status === "SENT" ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-700"
                    }`}>
                      {s.status}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex gap-2">
                      <button onClick={() => handlePrint(s)} className="text-blue-600 hover:underline text-xs">Print</button>
                      <button onClick={() => downloadPaySlipPdf(s).catch((e) => showToast(errMsg(e, "Failed to download PDF")))}
                        className="text-blue-600 hover:underline text-xs">PDF</button>
                      <button onClick={() => setEmailModal({ id: s.id, email: configuredEmail(s.employeeId) || s.sentTo || "", name: s.employeeName })}
                        className="text-purple-600 hover:underline text-xs">Email</button>
                      <button onClick={() => handleDelete(s.id)} className="text-red-600 hover:underline text-xs">Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
              {slips.length === 0 && (
                <tr><td colSpan={8} className="text-center py-8 text-gray-400">No pay slips found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════
   PAY SLIP HTML BUILDER (matches the uploaded DOCX template)
   ═══════════════════════════════════════════════════════════════ */
interface PaySlipData {
  employeeName: string;
  employeeId: string;
  designation: string;
  department: string;
  dateOfJoining: string;
  panNo: string;
  payMonth: string;
  workingDays: number;
  paidDate: string;
  noOfLeaves?: number | null;
  lossOfPay?: number | null;
  basic: number;
  hra: number;
  specialAllowances: number;
  grossSalary: number;
  providentFund: number;
  esi: number;
  professionalTax: number;
  tds: number;
  advances: number;
  totalDeductions: number;
  netSalary: number;
  netSalaryInWords: string;
}

function buildPaySlipHtml(data: PaySlipData): string {
  const doj = data.dateOfJoining
    ? displayDate(data.dateOfJoining)
    : "";
  const pd = data.paidDate
    ? displayDate(data.paidDate)
    : "";

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Pay Slip</title>
<style>
  @page { size: A4; margin: 15mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #222; }
  .letterhead { max-width: 700px; margin: 0 auto; text-align: center; }
  .letterhead img { display: block; height: 76px; width: auto; margin: 0 auto 6px; }
  .letterhead .lh-name { font-family: "Algerian", "Castellar", "Copperplate", "Copperplate Gothic Bold", Georgia, serif; font-size: 28px; font-weight: bold;
    color: #E30613; letter-spacing: 2px; line-height: 1.15; }
  .letterhead .lh-addr { color: #1F3864; font-size: 12px; margin-top: 5px; line-height: 1.5; }
  .letterhead .lh-addr b { font-weight: bold; }
  .letterhead .lh-gst { color: #1F3864; font-size: 12px; font-weight: bold; margin-top: 1px; }
  .lh-rule { max-width: 700px; margin: 8px auto 16px; border: 0; border-top: 1.5px solid #1F3864; }
  .container { border: 2px solid #1e3a5f; padding: 0; max-width: 700px; margin: auto; }
  .header { background: #1e3a5f; color: #fff; text-align: center; padding: 12px; font-size: 14px; font-weight: bold; letter-spacing: 1px; }
  .info-grid { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #ccc; }
  .info-cell { padding: 6px 12px; border-bottom: 1px solid #e5e5e5; display: flex; }
  .info-cell .label { width: 140px; font-weight: bold; color: #444; flex-shrink: 0; }
  .info-cell .value { color: #111; }
  .salary-table { width: 100%; border-collapse: collapse; }
  .salary-table th { background: #1e3a5f; color: #fff; padding: 8px 12px; text-align: left; font-size: 11px; }
  .salary-table td { padding: 6px 12px; border-bottom: 1px solid #e5e5e5; }
  .salary-table .amount { text-align: right; font-family: 'Courier New', monospace; }
  .salary-table .total-row td { background: #f0f4f8; font-weight: bold; border-top: 2px solid #1e3a5f; }
  .net-row td { background: #1e3a5f !important; color: #fff !important; font-weight: bold; font-size: 13px; border: none !important; }
  .words { padding: 10px 12px; font-style: italic; color: #333; border-top: 1px solid #ccc; }
  .footer { padding: 30px 12px 12px; text-align: right; }
  .footer .company { font-weight: bold; color: #1e3a5f; font-size: 12px; }
  .footer .sign { margin-top: 30px; font-weight: bold; font-size: 11px; color: #444; }
</style>
</head><body>
<div class="letterhead">
  <img src="${logoSrc}" alt="Arcadia Premium" />
  <div class="lh-name">PRANEETH ARCADIA PROPERTIES</div>
  <div class="lh-addr"><b>ADDRESS</b>: Sy No: 455P, 456, D.Pochampalli Village, Near ORR Service Road,<br>
    Dhundigal, Medchal - Malkajgiri Dist, Telangana - 500043</div>
  <div class="lh-gst">GSTIN: 36ABGFP4764M1ZM</div>
</div>
<hr class="lh-rule" />
<div class="container">
  <div class="header">PAY SLIP FOR THE MONTH OF ${monthLabel(data.payMonth)}</div>
  <div class="info-grid">
    <div class="info-cell"><span class="label">Name of Employee:</span><span class="value">${data.employeeName}</span></div>
    <div class="info-cell"><span class="label">Employee ID:</span><span class="value">${data.employeeId}</span></div>
    <div class="info-cell"><span class="label">Designation:</span><span class="value">${data.designation}</span></div>
    <div class="info-cell"><span class="label">Date of Joining:</span><span class="value">${doj}</span></div>
    <div class="info-cell"><span class="label">Department:</span><span class="value">${data.department}</span></div>
    <div class="info-cell"><span class="label">Working Days:</span><span class="value">${data.workingDays}</span></div>
    <div class="info-cell"><span class="label">PAN No:</span><span class="value">${data.panNo}</span></div>
    <div class="info-cell"><span class="label">No. of Leaves:</span><span class="value">${data.noOfLeaves ?? 0}</span></div>
    <div class="info-cell"><span class="label">Paid Days:</span><span class="value">${data.workingDays - (data.noOfLeaves ?? 0)}</span></div>
    <div class="info-cell"><span class="label">Paid Date:</span><span class="value">${pd}</span></div>
  </div>
  <table class="salary-table">
    <thead>
      <tr><th colspan="2">Earnings</th><th colspan="2">Deductions</th></tr>
      <tr><th>Description</th><th style="text-align:right">Amount</th><th>Description</th><th style="text-align:right">Amount</th></tr>
    </thead>
    <tbody>
      <tr>
        <td>BASIC</td><td class="amount">${fmt(data.basic)}</td>
        <td>PROVIDENT FUND</td><td class="amount">${fmt(data.providentFund)}</td>
      </tr>
      <tr>
        <td>HRA</td><td class="amount">${fmt(data.hra)}</td>
        <td>ESI</td><td class="amount">${fmt(data.esi)}</td>
      </tr>
      <tr>
        <td>SPECIAL ALLOWANCES</td><td class="amount">${fmt(data.specialAllowances)}</td>
        <td>PROFESSIONAL TAX</td><td class="amount">${fmt(data.professionalTax)}</td>
      </tr>
      <tr>
        <td></td><td></td>
        <td>TDS On Salary</td><td class="amount">${fmt(data.tds)}</td>
      </tr>
      <tr>
        <td></td><td></td>
        <td>Advances</td><td class="amount">${fmt(data.advances)}</td>
      </tr>
      <tr>
        <td></td><td></td>
        <td>Loss Of Pay (LOP)</td><td class="amount">${fmt(data.lossOfPay)}</td>
      </tr>
      <tr class="total-row">
        <td>GROSS SALARY</td><td class="amount">${fmt(data.grossSalary)}</td>
        <td>TOTAL DEDUCTIONS</td><td class="amount">${fmt(data.totalDeductions)}</td>
      </tr>
      <tr class="net-row">
        <td colspan="2">NET SALARY</td>
        <td colspan="2" class="amount" style="text-align:right;font-size:14px">${fmt(data.netSalary)}</td>
      </tr>
    </tbody>
  </table>
  <div class="words">Rupees In Words: <strong>${data.netSalaryInWords || numberToIndianWords(data.netSalary)}</strong></div>
  <div class="footer">
    <div class="company">For PRANEETH ARCADIA PROPERTIES</div>
    <div class="sign">Authorised Signatory</div>
  </div>
</div>
</body></html>`;
}
