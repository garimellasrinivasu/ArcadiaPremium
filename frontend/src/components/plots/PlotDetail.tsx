import { useCallback, useEffect, useState, type ReactNode } from "react";
import { errorText, plotProjectService, type PlotFile, type PlotProject, type ReviewStatus } from "../../services/plotProjectService";
import { formatDate, formatDateTime } from "../../utils/date";
import PlotFiles from "./PlotFiles";
import { CompareCard } from "./PlotCompare";
import { ProjectBadge, REVIEW, ReviewBadge, mapUrl, n, plotSizes, rs, rsShort, stars, startPrice } from "./plotCommon";

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0"><dt className="text-xs text-gray-500">{label}</dt><dd className="break-words text-sm font-medium text-gray-900">{children || "–"}</dd></div>
);
const Note = ({ label, text }: { label: string; text?: string | null }) =>
  text ? <div className="text-sm"><h4 className="font-semibold text-gray-800">{label}</h4><p className="whitespace-pre-wrap break-words text-gray-700">{text}</p></div> : null;

/** One visited project: details, review, photos, videos and papers. */
export default function PlotDetail({ id, ours, canEdit, isAdmin, myEmail, canDownload, onEdit, onBack, onBusy, onOursChanged }: {
  id: number; ours?: PlotProject; canEdit: boolean; isAdmin: boolean; myEmail: string; canDownload: boolean;
  onEdit: (p: PlotProject) => void; onBack: () => void; onBusy: (b: boolean) => void; onOursChanged: () => void;
}) {
  const [p, setP] = useState<PlotProject | null>(null);
  const [files, setFiles] = useState<PlotFile[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<ReviewStatus>("TO_REVIEW");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");

  useEffect(() => {
    plotProjectService.get(id).then((d) => { setP(d.project); setFiles(d.files); setStatus(d.project.reviewStatus); setNote(d.project.reviewNote || ""); })
      .catch((e) => setError(errorText(e)));
  }, [id]);

  // Check on videos being prepared
  const preparing = files.some((f) => f.status === "PROCESSING");
  useEffect(() => {
    if (!preparing) return;
    const t = setInterval(() => plotProjectService.get(id).then((d) => setFiles(d.files)).catch(() => {}), 6000);
    return () => clearInterval(t);
  }, [preparing, id]);
  const change = useCallback((u: (o: PlotFile[]) => PlotFile[]) => setFiles(u), []);

  if (!p) return error ? <p role="alert" className="text-red-700">{error} <button className="underline" onClick={onBack}>Back</button></p> : <p className="text-gray-500">Loading…</p>;

  const review = async () => {
    setSaving(true); setError(""); setSaved("");
    try { setP(await plotProjectService.review(id, status, note)); setSaved("Review saved"); } catch (e) { setError(errorText(e)); }
    setSaving(false);
  };
  const makeOurs = async () => {
    if (!window.confirm(`Compare all other projects with "${p.name}"?${ours ? ` It replaces "${ours.name}" as our project.` : ""}`)) return;
    try { setP(await plotProjectService.setOurs(id)); onOursChanged(); } catch (e) { setError(errorText(e)); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete "${p.name}" with all its ${files.length} photos and files? This can't be undone.`)) return;
    try { await plotProjectService.remove(id); onBack(); } catch (e) { setError(errorText(e)); }
  };
  const map = mapUrl(p);
  const btn = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50";

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm font-semibold text-arcadia-700 hover:underline">‹ All projects</button>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-xl font-bold text-gray-900">{p.name}</h2>
          <p className="text-sm text-gray-600">{[p.developer, p.location, p.visitDate && `Visited ${formatDate(p.visitDate)}`].filter(Boolean).join(" · ")}</p>
          <div className="mt-1.5"><ProjectBadge project={p} /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {map && <a href={map} target="_blank" rel="noopener noreferrer" className={btn}>📍 Open map</a>}
          {canEdit && <button className={btn} onClick={() => onEdit(p)}>Edit details</button>}
          {isAdmin && !p.ourProject && <button className={btn} onClick={() => void makeOurs()}>Set as our project</button>}
          {isAdmin && <button className={`${btn} text-red-700`} onClick={() => void remove()}>Delete</button>}
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 xl:col-span-2">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            <Fact label="Price per sq yd">{rs(p.pricePerSqYd)}</Fact>
            <Fact label="Smallest plot costs">{rsShort(startPrice(p))}</Fact>
            <Fact label="Plot sizes">{plotSizes(p)}</Fact>
            <Fact label="From Zaheerabad">{n(p.distanceKm, " km")}</Fact>
            <Fact label="Total area">{n(p.totalAcres, " acres")}</Fact>
            <Fact label="Total plots">{n(p.totalPlots)}</Fact>
            <Fact label="Plots available">{n(p.plotsAvailable)}</Fact>
            <Fact label="Stage">{p.stage}</Fact>
            <Fact label="Approval">{[p.approval, p.approvalNo].filter(Boolean).join(" · ")}</Fact>
            <Fact label="RERA number">{p.reraNo}</Fact>
            <Fact label="Road widths">{p.roadWidth}</Fact>
            <Fact label="Our rating"><span className="text-amber-600" aria-label={p.rating ? `${p.rating} out of 5` : "Not rated"}>{stars(p.rating)}</span></Fact>
            <Fact label="Their contact">{!p.contactName && !p.contactPhone && "–"}{p.contactName}{p.contactPhone && <a className="block text-arcadia-700 underline" href={`tel:${p.contactPhone.replace(/[^\d+]/g, "")}`}>{p.contactPhone}</a>}</Fact>
          </dl>
          {p.amenities && <div className="flex flex-wrap gap-1.5">{p.amenities.split(",").map((a) => <span key={a} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">{a.trim()}</span>)}</div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Note label="Good points" text={p.strengths} /><Note label="Weak points" text={p.weaknesses} />
            <Note label="Connectivity and nearby places" text={p.connectivity} /><Note label="Work done so far" text={p.developmentStatus} />
            <Note label="Offers and payment plan" text={p.offers} /><Note label="Other charges" text={p.otherCharges} />
            <Note label="Remarks for review" text={p.remarks} />
          </div>
          <p className="text-xs text-gray-500">Added by {p.createdBy} on {formatDateTime(p.createdAt)}{p.updatedAt !== p.createdAt && ` · Last changed by ${p.updatedBy} on ${formatDateTime(p.updatedAt)}`}</p>
        </div>
        {!p.ourProject && <div className="space-y-3 self-start rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <h3 className="font-bold text-gray-900">Review</h3>
          {isAdmin ? (
            <>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Review status">
                {(Object.keys(REVIEW) as ReviewStatus[]).map((s) => (
                  <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)} className={`rounded-lg border px-2 py-2 font-semibold ${status === s ? REVIEW[s].cls + " ring-2 ring-arcadia-400" : "border-gray-300 text-gray-600"}`}>{REVIEW[s].icon} {REVIEW[s].label}</button>
                ))}
              </div>
              <label className="block"><span className="mb-1 block font-medium text-gray-700">Review note</span>
                <textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2" /></label>
              <button disabled={saving} onClick={() => void review()} className="w-full rounded-lg bg-arcadia-600 py-2 font-semibold text-white hover:bg-arcadia-700 disabled:opacity-60">{saving ? "Saving…" : "Save review"}</button>
              {saved && <p role="status" className="text-green-800">✓ {saved}</p>}
            </>
          ) : (
            <><ReviewBadge status={p.reviewStatus} />{p.reviewNote && <p className="whitespace-pre-wrap break-words text-gray-700">{p.reviewNote}</p>}</>
          )}
          {p.reviewedAt && <p className="text-xs text-gray-500">Reviewed by {p.reviewedBy} on {formatDateTime(p.reviewedAt)}</p>}
        </div>}
      </div>
      {ours && !p.ourProject && ours.id !== p.id && <CompareCard project={p} ours={ours} />}
      <PlotFiles projectId={id} files={files} canEdit={canEdit} isAdmin={isAdmin} myEmail={myEmail} canDownload={canDownload} onChange={change} onBusy={onBusy} />
    </div>
  );
}
