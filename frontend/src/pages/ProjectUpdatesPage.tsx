import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { projectService } from "../services/projectService";
import type { ProjectDto } from "../services/projectService";
import { villaConstructionService } from "../services/villaConstructionService";
import type { VillaConstructionStatusDto } from "../services/villaConstructionService";
import {
  projectUpdateService,
  type ProjectUpdateDetails,
  type ProjectUpdateListItem,
  type UpdateRecipient,
  type UpdateSection,
  type UpdateStatus,
} from "../services/projectUpdateService";
import { ARCADIA_PLOTS, ARCADIA_CLUSTERS, CONSTRUCTION_PHASES, isArcadia, isAravindham, isKalpavruksha, isRedfern } from "./MasterPlanPage";
import { KALPAVRUKSHA_PLOTS } from "../data/kalpavrukshaPlots";
import { ARAVINDHAM_PLOTS } from "../data/aravindhamPlots";
import { REDFERN_PLOTS } from "../data/redfernPlots";
import { authService } from "../services/authService";
import { getProjectByName, useHeaderProjectSync } from "../utils/projectLogo";
import { formatDate, formatDateTime } from "../utils/date";

// ------------------------------------------------------------------ helpers

const CLUSTER_COLORS = ["#2563eb", "#16a34a", "#d97706", "#9333ea", "#db2777", "#0891b2"];
const EXTRA_SECTIONS = ["Club House", "Roads & Infrastructure", "Amenities & Landscaping", "Compound Wall & Entrance"];
const QUICK_SECTIONS = ["Cluster 5", "Club House", "Roads & Infrastructure", "Amenities & Landscaping", "Compound Wall & Entrance",
  "Model Villa", "Temple", "Sales Office", "Drainage & Water Supply", "Electrical & Street Lights"];

function errMsg(e: unknown, fallback = "Something went wrong"): string {
  const r = (e as { response?: { data?: unknown } })?.response?.data;
  if (r && typeof r === "object" && "message" in (r as Record<string, unknown>)) return String((r as { message: string }).message);
  return (e as Error)?.message || fallback;
}

/** Message from an error whose body is a Blob (PDF requests) */
async function blobErr(e: unknown): Promise<string> {
  const d = (e as { response?: { data?: unknown } })?.response?.data;
  if (d instanceof Blob) {
    try { return JSON.parse(await d.text()).message || "Request failed"; } catch { return "Request failed"; }
  }
  return errMsg(e);
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MON_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m ? `${MON_FULL[m - 1]} ${y}` : ym;
}

/** Last 12 months and this month, newest first */
function monthOptions(): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 0; i < 13; i++) {
    const v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    out.push({ value: v, label: `${d.getFullYear()}-${MON[d.getMonth()]}` });
    d.setMonth(d.getMonth() - 1);
  }
  return out;
}

function plotsFor(project: string) {
  if (isAravindham(project)) return ARAVINDHAM_PLOTS;
  if (isRedfern(project)) return REDFERN_PLOTS;
  if (isKalpavruksha(project)) return KALPAVRUKSHA_PLOTS;
  return ARCADIA_PLOTS;
}

function clustersFor(project: string) {
  return isArcadia(project) ? ARCADIA_CLUSTERS : [];
}

function defaultSections(project: string): string[] {
  const c = clustersFor(project).map((x) => x.name);
  return c.length ? [...c, ...EXTRA_SECTIONS] : ["Site Development", ...EXTRA_SECTIONS];
}

/** What the PDF counts progress from: stages, villas and clusters (counted on the server when the PDF is made) */
function summaryDefinition(project: string) {
  return JSON.stringify({
    phases: CONSTRUCTION_PHASES.map((p) => ({ key: p.key, label: p.label })),
    villas: plotsFor(project).map((p) => p.villa),
    clusters: clustersFor(project).map((c, i) => ({ name: c.name, color: CLUSTER_COLORS[i % CLUSTER_COLORS.length], villas: c.villas })),
  });
}

/** Resizes a photo in the browser: the photo (longest side 1600 px) and a thumbnail (480 px), both JPEG */
async function preparePhoto(file: File): Promise<{ full: Blob; thumb: Blob; width: number; height: number }> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const draw = (max: number, q: number) =>
    new Promise<{ blob: Blob; w: number; h: number }>((res, rej) => {
      const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * s);
      const h = Math.round(bmp.height * s);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, 0, 0, w, h);
      c.toBlob((b) => (b ? res({ blob: b, w, h }) : rej(new Error("Could not read the photo"))), "image/jpeg", q);
    });
  const full = await draw(1600, 0.82);
  const thumb = await draw(480, 0.72);
  bmp.close();
  return { full: full.blob, thumb: thumb.blob, width: full.w, height: full.h };
}

/** The project logo (SVG) drawn as a PNG for the PDF cover */
async function logoPng(project: string): Promise<Blob | null> {
  const src = getProjectByName(project)?.logo;
  if (!src) return null;
  const img = new Image();
  img.src = src;
  try { await img.decode(); } catch { return null; }
  const h = 240;
  const w = Math.round(((img.naturalWidth || 400) / (img.naturalHeight || 160)) * h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(img, 0, 0, w, h);
  return new Promise((res) => c.toBlob((b) => res(b), "image/png"));
}

const STATUS_STYLE: Record<UpdateStatus, string> = {
  DRAFT: "bg-gray-100 text-gray-700",
  SCHEDULED: "bg-blue-100 text-blue-700",
  SENDING: "bg-amber-100 text-amber-700",
  SENT: "bg-green-100 text-green-700",
  FAILED: "bg-red-100 text-red-700",
};
const STATUS_LABEL: Record<UpdateStatus, string> = { DRAFT: "Draft", SCHEDULED: "Scheduled", SENDING: "Sending…", SENT: "Sent", FAILED: "Failed" };

/** A photo loaded with the login token */
function AuthPhoto({ id, size = "thumb", className, onClick }: { id: number; size?: "thumb" | "full"; className?: string; onClick?: () => void }) {
  const [url, setUrl] = useState<string>("");
  useEffect(() => {
    let u = "";
    let live = true;
    projectUpdateService.photoBlob(id, size).then((b) => {
      if (!live) return;
      u = URL.createObjectURL(b);
      setUrl(u);
    }).catch(() => {});
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [id, size]);
  return url ? <img src={url} className={className} onClick={onClick} alt="" /> : <div className={`${className} bg-gray-100 animate-pulse`} />;
}

// ------------------------------------------------------------------ page

type Tab = "updates" | "mailing";

export default function ProjectUpdatesPage() {
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [project, setProject] = useState("");
  const [tab, setTab] = useState<Tab>("updates");
  const [canSend, setCanSend] = useState(false);
  const [myEmail, setMyEmail] = useState("");
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const chooseProject = useHeaderProjectSync(projects.map((p) => p.name), project, setProject);
  const logo = getProjectByName(project)?.logo;

  const notify = useCallback((text: string, error = false) => {
    setToast({ text, error });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), error || text.length > 80 ? 9000 : 4000);
  }, []);

  useEffect(() => {
    authService.getCurrentUser().then((u) => {
      const r = u.role?.name;
      setCanSend(r === "ADMIN" || r === "PARTNER");
      setMyEmail(u.email || "");
    }).catch(() => {});
    projectService.getMyProjects().then((list: ProjectDto[]) => {
      setProjects(list);
      if (list.length && !project) {
        const a = list.find((p) => p.name.toLowerCase().includes("arcadia"));
        setProject(a ? a.name : list[0].name);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-3">
          {logo && <img src={logo} alt={project} className="h-10 sm:h-12 w-auto object-contain shrink-0" />}
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-gray-800">Project Updates to Customers</h1>
            <p className="text-xs text-gray-500">Monthly progress newsletter as a PDF, emailed to customers on the 1st of every month</p>
          </div>
        </div>
        <select value={project} onChange={(e) => chooseProject(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-500">
          {projects.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
      </div>

      <div className="flex gap-1.5 bg-gray-100 p-1.5 rounded-lg w-fit">
        <button onClick={() => setTab("updates")}
          className={`px-3 py-1.5 rounded-md text-xs font-medium ${tab === "updates" ? "bg-amber-600 text-white shadow" : "text-gray-600 hover:bg-gray-200"}`}>
          Monthly Updates
        </button>
        {canSend && (
          <button onClick={() => setTab("mailing")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${tab === "mailing" ? "bg-amber-600 text-white shadow" : "text-gray-600 hover:bg-gray-200"}`}>
            Customer Mailing List
          </button>
        )}
      </div>

      {project && tab === "updates" && <UpdatesTab key={project} project={project} canSend={canSend} myEmail={myEmail} notify={notify} />}
      {project && tab === "mailing" && canSend && <MailingTab key={project} project={project} notify={notify} />}

      {toast && (
        <div onClick={() => setToast(null)}
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-lg shadow-lg text-sm cursor-pointer ${toast.error ? "bg-red-600 text-white" : "bg-gray-900 text-white"}`}>
          {toast.text}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ monthly updates

function UpdatesTab({ project, canSend, myEmail, notify }: { project: string; canSend: boolean; myEmail: string; notify: (t: string, e?: boolean) => void }) {
  const [list, setList] = useState<ProjectUpdateListItem[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [newMonth, setNewMonth] = useState(monthOptions()[0].value);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async (select?: number) => {
    try {
      const l = await projectUpdateService.list(project);
      setList(l);
      setSelected((cur) => select ?? (cur && l.some((x) => x.id === cur) ? cur : l[0]?.id ?? null));
    } catch (e) {
      notify(errMsg(e, "Could not load updates"), true);
    }
  }, [project, notify]);

  useEffect(() => { load(); }, [load]);

  const create = async () => {
    setCreating(true);
    try {
      const u = await projectUpdateService.create(project, newMonth, defaultSections(project));
      const png = await logoPng(project);
      if (png) await projectUpdateService.uploadLogo(u.id, png).catch(() => {});
      if (!u.summaryJson && clustersFor(project).length) await projectUpdateService.update(u.id, { summaryJson: summaryDefinition(project) });
      notify(`Update for ${monthLabel(newMonth)} created. Add photos to each section.`);
      await load(u.id);
    } catch (e) {
      notify(errMsg(e, "Could not create the update"), true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden h-fit">
        <div className="p-3 border-b border-gray-100 space-y-2">
          <p className="text-xs font-semibold text-gray-600">New monthly update</p>
          <div className="flex gap-2">
            <select value={newMonth} onChange={(e) => setNewMonth(e.target.value)} className="flex-1 border border-gray-300 rounded-lg px-2 py-1.5 text-sm">
              {monthOptions().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
            <button onClick={create} disabled={creating}
              className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 disabled:opacity-50">
              {creating ? "…" : "+ Create"}
            </button>
          </div>
          <p className="text-[11px] text-gray-400">Sections are copied from last month's update.</p>
        </div>
        {list.length === 0 && <p className="p-4 text-sm text-gray-500">No updates yet for this project.</p>}
        <ul className="divide-y divide-gray-100 max-h-[60vh] overflow-y-auto">
          {list.map((u) => (
            <li key={u.id}>
              <button onClick={() => setSelected(u.id)}
                className={`w-full text-left px-3 py-2.5 hover:bg-amber-50 ${selected === u.id ? "bg-amber-50 border-l-4 border-amber-600" : "border-l-4 border-transparent"}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-gray-800">{monthLabel(u.updateMonth)}</span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${STATUS_STYLE[u.status]}`}>{STATUS_LABEL[u.status]}</span>
                </div>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {u.newsletterNo ? `No. ${u.newsletterNo} · ` : ""}{u.photoCount ?? 0} photos
                  {u.status === "SCHEDULED" && u.sendOn ? ` · sends ${formatDate(u.sendOn)}` : ""}
                  {u.status === "SENT" && u.sentAt ? ` · ${u.sentCount} sent ${formatDate(u.sentAt)}` : ""}
                </p>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div>
        {selected ? (
          <UpdateEditor key={selected} id={selected} project={project} canSend={canSend} myEmail={myEmail} notify={notify}
            onChanged={() => load()} onDeleted={() => { setSelected(null); load(); }} />
        ) : (
          <div className="bg-white rounded-xl border border-dashed border-gray-300 p-10 text-center text-gray-500 text-sm">
            Create the update for a month to start adding site photos.
          </div>
        )}
      </div>
    </div>
  );
}

function UpdateEditor({ id, project, canSend, myEmail, notify, onChanged, onDeleted }: {
  id: number; project: string; canSend: boolean; myEmail: string;
  notify: (t: string, e?: boolean) => void; onChanged: () => void; onDeleted: () => void;
}) {
  const [u, setU] = useState<ProjectUpdateDetails | null>(null);
  const [intro, setIntro] = useState("");
  const [closing, setClosing] = useState("");
  const [newsNo, setNewsNo] = useState("");
  const [sendOn, setSendOn] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string>("");
  const [testEmail, setTestEmail] = useState(myEmail);
  const [newSection, setNewSection] = useState("");
  const [viewer, setViewer] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await projectUpdateService.get(id);
      setU(d);
      setIntro(d.introText || "");
      setClosing(d.closingText || "");
      setNewsNo(d.newsletterNo ? String(d.newsletterNo) : "");
      setSendOn(d.sendOn || "");
      setDirty(false);
    } catch (e) {
      notify(errMsg(e, "Could not load the update"), true);
    }
  }, [id, notify]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!testEmail && myEmail) setTestEmail(myEmail); }, [myEmail, testEmail]);

  // Poll while sending
  useEffect(() => {
    if (u?.status !== "SENDING") return;
    const t = window.setInterval(async () => {
      const d = await projectUpdateService.get(id).catch(() => null);
      if (d && d.status !== "SENDING") { setU(d); onChanged(); notify(`Sent to ${d.sentCount ?? 0} customers${d.failedCount ? `, ${d.failedCount} failed` : ""}.`, !!d.failedCount); }
    }, 5000);
    return () => window.clearInterval(t);
  }, [u?.status, id, onChanged, notify]);

  if (!u) return <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-gray-500 text-sm">Loading…</div>;

  const locked = u.status === "SENDING";
  const includeSummary = !!u.summaryJson;
  const photoCount = u.sections.reduce((n, s) => n + s.photos.length, 0);

  const saveDetails = async (extra: Record<string, unknown> = {}) => {
    setBusy("save");
    try {
      const d = await projectUpdateService.update(id, { introText: intro, closingText: closing, newsletterNo: newsNo, sendOn: sendOn || null, ...extra });
      setU(d);
      setDirty(false);
      const png = await logoPng(project);
      if (png) projectUpdateService.uploadLogo(id, png).catch(() => {});
      onChanged();
      return true;
    } catch (e) {
      notify(errMsg(e, "Could not save"), true);
      return false;
    } finally {
      setBusy("");
    }
  };

  const toggleSummary = async (on: boolean) => {
    if (await saveDetails({ summaryJson: on ? summaryDefinition(project) : null }))
      notify(on ? "Progress summary will be included in the PDF" : "Progress summary removed from the PDF");
  };

  const previewPdf = async () => {
    if (dirty && !(await saveDetails())) return;
    setBusy("pdf");
    const w = window.open("", "_blank");
    try {
      const blob = await projectUpdateService.pdf(id);
      const url = URL.createObjectURL(blob);
      if (w) w.location.href = url;
      else {
        const a = document.createElement("a");
        a.href = url;
        a.download = `${project.replace(/[^A-Za-z0-9]+/g, "_")}_Progress_Update_${u.updateMonth}.pdf`;
        a.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 120000);
      if (blob.size > 15 * 1024 * 1024) notify(`The PDF is ${(blob.size / 1048576).toFixed(1)} MB. Above 17 MB it can't be emailed — remove some photos.`, true);
    } catch (e) {
      w?.close();
      notify(await blobErr(e), true);
    } finally {
      setBusy("");
    }
  };

  const sendTest = async () => {
    if (dirty && !(await saveDetails())) return;
    setBusy("test");
    try {
      const r = await projectUpdateService.sendTest(id, testEmail);
      notify(r.message);
    } catch (e) {
      notify(errMsg(e, "Test email failed"), true);
    } finally {
      setBusy("");
    }
  };

  const schedule = async () => {
    if (!sendOn) { notify("Choose the date to send", true); return; }
    if (!window.confirm(`Approve this update and email it to all customers on ${formatDate(sendOn)} at 9 AM?\n\nEngineers can still add photos until then.`)) return;
    if (dirty && !(await saveDetails())) return;
    setBusy("schedule");
    try {
      setU(await projectUpdateService.schedule(id, sendOn));
      onChanged();
      notify(`Scheduled — it will be emailed to customers on ${formatDate(sendOn)} at 9 AM.`);
    } catch (e) {
      notify(errMsg(e, "Could not schedule"), true);
    } finally {
      setBusy("");
    }
  };

  const unschedule = async () => {
    setBusy("schedule");
    try {
      setU(await projectUpdateService.unschedule(id));
      onChanged();
      notify("Schedule cancelled. The update is a draft again.");
    } catch (e) {
      notify(errMsg(e), true);
    } finally {
      setBusy("");
    }
  };

  const sendNow = async () => {
    const again = u.status === "SENT";
    if (!window.confirm(again
      ? `This update was already sent on ${formatDateTime(u.sentAt)}. Send it to ALL customers again now?`
      : "Email this update to ALL customers in the mailing list now?")) return;
    if (dirty && !(await saveDetails())) return;
    setBusy("send");
    try {
      const r = await projectUpdateService.sendNow(id);
      notify(r.message);
      await load();
      onChanged();
    } catch (e) {
      notify(errMsg(e, "Could not send"), true);
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete the ${monthLabel(u.updateMonth)} update with its ${photoCount} photos? This cannot be undone.`)) return;
    try {
      await projectUpdateService.remove(id);
      notify("Update deleted");
      onDeleted();
    } catch (e) {
      notify(errMsg(e), true);
    }
  };

  const addSection = async (title: string) => {
    if (!title.trim()) return;
    try {
      setU(await projectUpdateService.addSection(id, title.trim()));
      setNewSection("");
    } catch (e) {
      notify(errMsg(e), true);
    }
  };

  const allPhotos = u.sections.flatMap((s) => s.photos.map((p) => ({ ...p, section: s.title })));

  return (
    <div className="space-y-4">
      {/* Header and actions */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-gray-800">{monthLabel(u.updateMonth)}</h2>
              <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${STATUS_STYLE[u.status]}`}>{STATUS_LABEL[u.status]}</span>
            </div>
            <p className="text-xs text-gray-500 mt-0.5">
              {u.sections.length} sections · {photoCount} photos
              {u.createdBy ? ` · created by ${u.createdBy}` : ""}
              {u.status === "SCHEDULED" && u.sendOn ? ` · will be emailed on ${formatDate(u.sendOn)} at 9 AM` : ""}
              {u.status === "SENT" && u.sentAt ? ` · emailed to ${u.sentCount} customers on ${formatDateTime(u.sentAt)}` : ""}
            </p>
            {u.failedEmails && (u.status === "SENT" || u.status === "FAILED") && (
              <p className="text-xs text-red-600 mt-1">Not delivered: {u.failedEmails}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={previewPdf} disabled={!!busy}
              className="px-3 py-1.5 bg-gray-800 text-white rounded-lg text-sm font-medium hover:bg-gray-900 disabled:opacity-50">
              {busy === "pdf" ? "Building PDF…" : "Preview PDF"}
            </button>
            {canSend && (u.status === "DRAFT" || u.status === "FAILED") && (
              <button onClick={schedule} disabled={!!busy}
                className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
                Approve &amp; Schedule
              </button>
            )}
            {canSend && u.status === "SCHEDULED" && (
              <button onClick={unschedule} disabled={!!busy}
                className="px-3 py-1.5 border border-blue-600 text-blue-700 rounded-lg text-sm font-medium hover:bg-blue-50 disabled:opacity-50">
                Cancel Schedule
              </button>
            )}
            {canSend && !locked && (
              <button onClick={sendNow} disabled={!!busy}
                className="px-3 py-1.5 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                {busy === "send" ? "Starting…" : u.status === "SENT" ? "Send Again" : "Send Now"}
              </button>
            )}
            {canSend && !locked && (
              <button onClick={remove} className="px-3 py-1.5 border border-red-300 text-red-600 rounded-lg text-sm hover:bg-red-50">Delete</button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[120px_180px_1fr] gap-3">
          <label className="text-xs text-gray-600">Newsletter No.
            <input type="number" min={1} value={newsNo} onChange={(e) => { setNewsNo(e.target.value); setDirty(true); }}
              className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-gray-600">Send to customers on
            <input type="date" value={sendOn} disabled={u.status === "SENT" || locked} onChange={(e) => { setSendOn(e.target.value); setDirty(true); }}
              className="mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm disabled:bg-gray-50" />
            <span className="text-[10px] text-gray-400">Normally the 1st of the next month, at 9 AM</span>
          </label>
          <div className="text-xs text-gray-600 sm:col-span-2 xl:col-span-1">Send a test copy to
            <div className="mt-1 flex gap-2">
              <input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@example.com"
                className="flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
              <button onClick={sendTest} disabled={!!busy || !testEmail}
                className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm hover:bg-gray-50 disabled:opacity-50 whitespace-nowrap">
                {busy === "test" ? "Sending…" : "Send test"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Progress summary */}
      <ProgressSummaryCard project={project} include={includeSummary} onToggle={toggleSummary} busy={busy === "save"} />

      {/* Letter */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-gray-700">
            Cover page letter
            {dirty && <span className="ml-2 text-xs font-medium text-amber-700">● Unsaved changes</span>}
          </h3>
          {dirty || busy === "save" ? (
            <button onClick={() => saveDetails().then((ok) => ok && notify("Saved"))} disabled={!!busy}
              className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 disabled:opacity-60">
              {busy === "save" ? "Saving…" : "Save changes"}
            </button>
          ) : (
            <span className="text-sm font-medium text-green-700" title="Edit the letter, closing note, newsletter no. or send date to save again">✓ Saved</span>
          )}
        </div>
        <textarea value={intro} onChange={(e) => { setIntro(e.target.value); setDirty(true); }} rows={7}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm leading-relaxed" placeholder="Dear Customer, …" />
        <label className="block text-xs font-semibold text-gray-600">Closing note (last page)</label>
        <textarea value={closing} onChange={(e) => { setClosing(e.target.value); setDirty(true); }} rows={3}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm leading-relaxed" />
        <p className="text-[11px] text-gray-400">Leave a blank line between paragraphs. The cover shows the project logo, the month and the cover photo (★ on any photo below).</p>
      </div>

      {/* Sections */}
      {u.sections.map((s, i) => (
        <SectionCard key={s.id} section={s} index={i} count={u.sections.length} coverPhotoId={u.coverPhotoId}
          notify={notify} reload={async () => { await load(); onChanged(); }} onOpen={(pid) => setViewer(pid)}
          setCover={async (pid) => { if (await saveDetails({ coverPhotoId: pid })) notify("Cover photo set"); }} />
      ))}

      <div className="bg-white rounded-xl border border-dashed border-gray-300 p-4 space-y-2">
        <p className="text-sm font-semibold text-gray-700">Add a section</p>
        <div className="flex gap-2">
          <input value={newSection} onChange={(e) => setNewSection(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addSection(newSection)}
            placeholder="e.g. Cluster 5, Club House, Roads" className="flex-1 border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
          <button onClick={() => addSection(newSection)} className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700">Add</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_SECTIONS.filter((q) => !u.sections.some((s) => s.title.toLowerCase() === q.toLowerCase())).map((q) => (
            <button key={q} onClick={() => addSection(q)} className="text-xs px-2.5 py-1 rounded-full bg-gray-100 text-gray-700 hover:bg-amber-100">+ {q}</button>
          ))}
        </div>
      </div>

      {viewer !== null && (
        <PhotoViewer photos={allPhotos} startId={viewer} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}

function SectionCard({ section, index, count, coverPhotoId, notify, reload, onOpen, setCover }: {
  section: UpdateSection; index: number; count: number; coverPhotoId: number | null;
  notify: (t: string, e?: boolean) => void; reload: () => Promise<void>; onOpen: (pid: number) => void; setCover: (pid: number) => void;
}) {
  const [title, setTitle] = useState(section.title);
  const [desc, setDesc] = useState(section.description || "");
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setTitle(section.title); setDesc(section.description || ""); }, [section.title, section.description]);

  const saveField = async (body: Record<string, unknown>) => {
    try { await projectUpdateService.updateSection(section.id, body); } catch (e) { notify(errMsg(e, "Could not save"), true); }
  };

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
    if (!list.length) { notify("Choose photo files (JPG or PNG)", true); return; }
    setUploading({ done: 0, total: list.length });
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      try {
        const p = await preparePhoto(list[i]);
        await projectUpdateService.addPhoto(section.id, p.full, p.thumb, p.width, p.height);
      } catch (e) {
        failed++;
        console.warn("Photo upload failed", list[i].name, e);
      }
      setUploading({ done: i + 1, total: list.length });
    }
    setUploading(null);
    await reload();
    notify(failed ? `${list.length - failed} uploaded, ${failed} could not be read (use JPG photos)` : `${list.length} photo${list.length > 1 ? "s" : ""} added to ${section.title}`, failed > 0);
  };

  const del = async () => {
    if (!window.confirm(`Remove the section "${section.title}"${section.photos.length ? ` and its ${section.photos.length} photos` : ""}?`)) return;
    try { await projectUpdateService.deleteSection(section.id); await reload(); } catch (e) { notify(errMsg(e), true); }
  };

  const move = async (d: -1 | 1) => {
    try { await projectUpdateService.moveSection(section.id, d); await reload(); } catch (e) { notify(errMsg(e), true); }
  };

  const delPhoto = async (pid: number) => {
    if (!window.confirm("Remove this photo?")) return;
    try { await projectUpdateService.deletePhoto(pid); await reload(); } catch (e) { notify(errMsg(e), true); }
  };

  return (
    <div className={`bg-white rounded-xl border shadow-sm overflow-hidden ${drag ? "border-amber-500 ring-2 ring-amber-200" : "border-gray-200"}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}>
      <div className="flex items-center gap-2 px-4 py-2.5 bg-gray-50 border-b border-gray-100">
        <span className="text-xs font-bold text-amber-700 w-5">{index + 1}</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== section.title && saveField({ title }).then(reload)}
          className="flex-1 min-w-0 bg-transparent font-semibold text-gray-800 text-sm border-b border-transparent hover:border-gray-300 focus:border-amber-500 focus:outline-none py-0.5" />
        <span className="text-[11px] text-gray-500 whitespace-nowrap">{section.photos.length} photos</span>
        <button onClick={() => move(-1)} disabled={index === 0} title="Move up" className="px-1.5 text-gray-500 hover:text-gray-800 disabled:opacity-30">▲</button>
        <button onClick={() => move(1)} disabled={index === count - 1} title="Move down" className="px-1.5 text-gray-500 hover:text-gray-800 disabled:opacity-30">▼</button>
        <button onClick={del} title="Remove section" className="px-1.5 text-red-500 hover:text-red-700">✕</button>
      </div>
      <div className="p-4 space-y-3">
        <textarea value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== (section.description || "") && saveField({ description: desc })}
          rows={3} placeholder={`Work done this month in ${section.title}. Start a line with "-" for a bullet point.`}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm leading-relaxed" />

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
          {section.photos.map((p) => (
            <PhotoTile key={p.id} id={p.id} caption={p.caption} cover={coverPhotoId === p.id}
              onOpen={() => onOpen(p.id)} onCover={() => setCover(p.id)} onDelete={() => delPhoto(p.id)}
              onCaption={async (c) => { try { await projectUpdateService.updatePhoto(p.id, { caption: c }); } catch (e) { notify(errMsg(e), true); } }} />
          ))}
          <button onClick={() => fileRef.current?.click()} disabled={!!uploading}
            className="aspect-[4/3] rounded-lg border-2 border-dashed border-gray-300 hover:border-amber-500 hover:bg-amber-50 flex flex-col items-center justify-center text-gray-500 text-xs gap-1 disabled:opacity-60">
            {uploading ? (
              <>
                <span className="font-semibold text-amber-700">Uploading {uploading.done}/{uploading.total}</span>
                <span className="w-3/4 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                  <span className="block h-full bg-amber-500" style={{ width: `${(uploading.done / uploading.total) * 100}%` }} />
                </span>
              </>
            ) : (
              <>
                <span className="text-2xl leading-none">＋</span>
                <span>Add photos</span>
                <span className="text-[10px] text-gray-400">or drop them here</span>
              </>
            )}
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden"
            onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
        </div>
      </div>
    </div>
  );
}

function PhotoTile({ id, caption, cover, onOpen, onCover, onDelete, onCaption }: {
  id: number; caption: string | null; cover: boolean; onOpen: () => void; onCover: () => void; onDelete: () => void; onCaption: (c: string) => void;
}) {
  const [c, setC] = useState(caption || "");
  return (
    <div className="space-y-1">
      <div className="relative group aspect-[4/3] rounded-lg overflow-hidden bg-gray-100">
        <AuthPhoto id={id} className="w-full h-full object-cover cursor-zoom-in" onClick={onOpen} />
        <button onClick={onCover} title={cover ? "Cover photo" : "Use as cover photo"}
          className={`absolute top-1 left-1 w-7 h-7 rounded-full text-sm flex items-center justify-center shadow ${cover ? "bg-amber-500 text-white" : "bg-white/90 text-gray-500 opacity-0 group-hover:opacity-100"}`}>★</button>
        <button onClick={onDelete} title="Remove photo"
          className="absolute top-1 right-1 w-7 h-7 rounded-full bg-white/90 text-red-600 text-sm flex items-center justify-center shadow opacity-0 group-hover:opacity-100">✕</button>
      </div>
      <input value={c} onChange={(e) => setC(e.target.value)} onBlur={() => c !== (caption || "") && onCaption(c)} placeholder="Caption (optional)"
        className="w-full border border-gray-200 rounded px-2 py-1 text-[11px]" />
    </div>
  );
}

function PhotoViewer({ photos, startId, onClose }: { photos: { id: number; caption: string | null; section: string }[]; startId: number; onClose: () => void }) {
  const [i, setI] = useState(Math.max(0, photos.findIndex((p) => p.id === startId)));
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => Math.min(photos.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [photos.length, onClose]);
  const p = photos[i];
  if (!p) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4" onClick={onClose}>
      <div className="max-w-5xl w-full flex-1 flex items-center justify-center min-h-0" onClick={(e) => e.stopPropagation()}>
        <AuthPhoto key={p.id} id={p.id} size="full" className="max-h-[80vh] max-w-full object-contain rounded" />
      </div>
      <p className="text-white text-sm mt-3">{p.section}{p.caption ? ` — ${p.caption}` : ""} <span className="text-white/60">({i + 1}/{photos.length})</span></p>
      <div className="flex gap-3 mt-2" onClick={(e) => e.stopPropagation()}>
        <button onClick={() => setI(Math.max(0, i - 1))} className="px-3 py-1 bg-white/20 text-white rounded">‹ Prev</button>
        <button onClick={onClose} className="px-3 py-1 bg-white/20 text-white rounded">Close</button>
        <button onClick={() => setI(Math.min(photos.length - 1, i + 1))} className="px-3 py-1 bg-white/20 text-white rounded">Next ›</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ progress summary (same as Work Execution Updates)

function ProgressSummaryCard({ project, include, onToggle, busy }: { project: string; include: boolean; onToggle: (on: boolean) => void; busy: boolean }) {
  const [statuses, setStatuses] = useState<VillaConstructionStatusDto[] | null>(null);
  useEffect(() => {
    villaConstructionService.getAllByProject(project).then(setStatuses).catch(() => setStatuses([]));
  }, [project]);

  const data = useMemo(() => {
    if (!statuses) return null;
    const plots = plotsFor(project);
    const done = new Set(statuses.filter((s) => s.activity1Done).map((s) => `${s.villaNumber}-${s.phase}`));
    const stages = CONSTRUCTION_PHASES.map((ph) => ({ label: ph.label, done: plots.filter((p) => done.has(`${p.villa}-${ph.key}`)).length, total: plots.length }));
    const total = plots.length * CONSTRUCTION_PHASES.length;
    const sum = stages.reduce((n, s) => n + s.done, 0);
    const clusters = clustersFor(project).map((c, i) => {
      const cp = plots.filter((p) => c.villas.includes(p.villa));
      const st = CONSTRUCTION_PHASES.map((ph) => {
        const n = cp.filter((p) => done.has(`${p.villa}-${ph.key}`)).length;
        return { label: ph.label, pct: cp.length ? Math.round((n / cp.length) * 100) : 0, n };
      });
      const cd = st.reduce((n, s) => n + s.n, 0);
      const ct = cp.length * CONSTRUCTION_PHASES.length;
      return { name: c.name, color: CLUSTER_COLORS[i % CLUSTER_COLORS.length], villas: cp.length, done: cd, total: ct, pct: ct ? Math.round((cd / ct) * 100) : 0, stages: st };
    });
    return { stages, pct: total ? Math.round((sum / total) * 100) : 0, sum, total, villas: plots.length, clusters, any: sum > 0 };
  }, [statuses, project]);

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-gray-100">
        <div>
          <h3 className="font-semibold text-gray-700">Progress at a Glance (PDF page 2)</h3>
          <p className="text-[11px] text-gray-500">Counted from Work Execution Updates at the moment the PDF is made, so it is always current.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
          <input type="checkbox" checked={include} disabled={busy} onChange={(e) => onToggle(e.target.checked)} className="w-4 h-4 accent-amber-600" />
          Include in PDF
        </label>
      </div>
      {!data ? (
        <p className="p-4 text-sm text-gray-500">Loading progress…</p>
      ) : !data.any ? (
        <p className="p-4 text-sm text-gray-500">No construction progress is recorded for this project yet in Work Execution Updates.{include ? " Untick “Include in PDF” until work starts." : ""}</p>
      ) : (
        <div className={include ? "" : "opacity-50"}>
          <div className="p-4 flex items-center gap-4">
            <span className="text-3xl font-bold text-amber-700">{data.pct}%</span>
            <div className="flex-1">
              <div className="w-full bg-gray-200 rounded-full h-2.5"><div className="h-2.5 rounded-full bg-amber-600" style={{ width: `${data.pct}%` }} /></div>
              <p className="text-[11px] text-gray-500 mt-1">{data.sum} of {data.total} stage completions across {data.villas} villas</p>
            </div>
          </div>
          {data.clusters.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-gray-200 border-t border-gray-100">
              {data.clusters.map((c) => (
                <div key={c.name} className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold" style={{ color: c.color }}>{c.name}</h4>
                    <span className="text-lg font-bold" style={{ color: c.color }}>{c.pct}%</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-2"><div className="h-2 rounded-full" style={{ width: `${c.pct}%`, background: c.color }} /></div>
                  <p className="text-[11px] text-gray-500">{c.done}/{c.total} activities · {c.villas} villas</p>
                  <div className="space-y-0.5">
                    {c.stages.map((s) => (
                      <div key={s.label} className="flex items-center gap-2 text-[10px]">
                        <span className="text-gray-600 w-28 truncate">{s.label}</span>
                        <div className="flex-1 bg-gray-100 rounded-full h-1.5"><div className="h-1.5 rounded-full" style={{ width: `${s.pct}%`, background: c.color }} /></div>
                        <span className="text-gray-500 w-8 text-right">{s.pct}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 p-4 border-t border-gray-100">
              {data.stages.map((s) => (
                <div key={s.label} className="text-xs">
                  <div className="flex justify-between text-gray-600"><span>{s.label}</span><span>{s.done}/{s.total}</span></div>
                  <div className="w-full bg-gray-100 rounded-full h-1.5 mt-1"><div className="h-1.5 rounded-full bg-amber-500" style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ customer mailing list

function MailingTab({ project, notify }: { project: string; notify: (t: string, e?: boolean) => void }) {
  const [list, setList] = useState<UpdateRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ customerName: "", villaNumber: "", email: "" });
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    try { setList(await projectUpdateService.recipients(project)); } catch (e) { notify(errMsg(e), true); } finally { setLoading(false); }
  }, [project, notify]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    try {
      await projectUpdateService.addRecipient({ projectName: project, ...form });
      setForm({ customerName: "", villaNumber: "", email: "" });
      await load();
    } catch (e) {
      notify(errMsg(e), true);
    }
  };

  const importPaste = async () => {
    try {
      const r = await projectUpdateService.importLines(project, paste);
      notify(`${r.added} added, ${r.skipped} already in the list${r.invalid.length ? `, ${r.invalid.length} lines without a valid email` : ""}`, r.invalid.length > 0);
      if (!r.invalid.length) { setPaste(""); setShowPaste(false); } else setPaste(r.invalid.join("\n"));
      await load();
    } catch (e) {
      notify(errMsg(e), true);
    }
  };

  const importBookings = async () => {
    try {
      const r = await projectUpdateService.importBookings(project);
      notify(r.added || r.skipped ? `${r.added} customers added from villa bookings, ${r.skipped} already in the list` : "No villa bookings with an email were found for this project");
      await load();
    } catch (e) {
      notify(errMsg(e), true);
    }
  };

  const toggle = async (r: UpdateRecipient) => {
    try { await projectUpdateService.updateRecipient(r.id, { active: !r.active }); await load(); } catch (e) { notify(errMsg(e), true); }
  };

  const remove = async (r: UpdateRecipient) => {
    if (!window.confirm(`Remove ${r.email} from the mailing list?`)) return;
    try { await projectUpdateService.deleteRecipient(r.id); await load(); } catch (e) { notify(errMsg(e), true); }
  };

  const shown = list.filter((r) => !filter || `${r.customerName} ${r.villaNumber} ${r.email}`.toLowerCase().includes(filter.toLowerCase()));
  const active = list.filter((r) => r.active).length;

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-gray-700">Customer Mailing List — {project}</h3>
          <p className="text-xs text-gray-500">{active} customers receive the monthly update{list.length > active ? ` · ${list.length - active} paused` : ""}. Each customer gets their own email.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setShowPaste((s) => !s)} className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm hover:bg-gray-50">Paste from Excel</button>
          <button onClick={importBookings} className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm hover:bg-gray-50">Import from villa bookings</button>
        </div>
      </div>

      {showPaste && (
        <div className="p-4 border-b border-gray-100 bg-amber-50/50 space-y-2">
          <p className="text-xs text-gray-600">Paste rows copied from Excel — one customer per line: <b>Name, Villa No, Email</b> (the email is picked up wherever it is).</p>
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={6} placeholder={"Customer Name\t45\tname@example.com"}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono" />
          <button onClick={importPaste} disabled={!paste.trim()} className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 disabled:opacity-50">Add customers</button>
        </div>
      )}

      <div className="p-4 border-b border-gray-100 grid grid-cols-1 sm:grid-cols-[1fr_110px_1.3fr_auto] gap-2">
        <input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Customer name" className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
        <input value={form.villaNumber} onChange={(e) => setForm({ ...form, villaNumber: e.target.value })} placeholder="Villa No." className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
        <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Email" type="email" className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
        <button onClick={add} disabled={!form.email} className="px-4 py-1.5 bg-amber-600 text-white rounded-lg text-sm font-medium hover:bg-amber-700 disabled:opacity-50">Add</button>
      </div>

      <div className="p-3 border-b border-gray-100">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search name, villa or email" className="w-full sm:w-72 border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
      </div>
      {loading ? <p className="p-4 text-sm text-gray-500">Loading…</p> : shown.length === 0 ? (
        <p className="p-6 text-sm text-gray-500 text-center">No customers yet. Add them above, paste from Excel, or import from villa bookings.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr><th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">Customer</th><th className="px-3 py-2 text-left">Villa</th><th className="px-3 py-2 text-left">Email</th><th className="px-3 py-2 text-center">Receives updates</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map((r, i) => (
                <tr key={r.id} className={r.active ? "" : "text-gray-400"}>
                  <td className="px-3 py-2">{i + 1}</td>
                  <td className="px-3 py-2">{r.customerName || "—"}</td>
                  <td className="px-3 py-2">{r.villaNumber || "—"}</td>
                  <td className="px-3 py-2">{r.email}</td>
                  <td className="px-3 py-2 text-center">
                    <button onClick={() => toggle(r)} className={`text-xs px-2 py-0.5 rounded-full ${r.active ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}>{r.active ? "Yes" : "Paused"}</button>
                  </td>
                  <td className="px-3 py-2 text-right"><button onClick={() => remove(r)} className="text-red-500 hover:text-red-700 text-xs">Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
