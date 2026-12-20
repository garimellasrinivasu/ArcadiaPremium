import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorText, plotProjectService, type FileCategory, type PlotFile } from "../../services/plotProjectService";
import FilePreview from "../FilePreview";
import { formatDateTime } from "../../utils/date";
import { GROUPS, size } from "./plotCommon";

interface Job { key: number; category: FileCategory; file: File; pct: number; state: "waiting" | "uploading" | "failed"; error?: string }
let nextKey = 1;

/** Full-screen viewer: photos (swipe with the arrows), videos and documents. */
function Viewer({ files, start, canDownload, onClose }: { files: PlotFile[]; start: number; canDownload: boolean; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(false);
  const f = files[i];
  const go = useCallback((d: number) => setI((x) => (x + d + files.length) % files.length), [files.length]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); };
    window.addEventListener("keydown", key);
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = old; };
  }, [go, onClose]);
  useEffect(() => {
    setBlob(null); setError(""); setZoom(false);
    if (f.kind !== "DOCUMENT") return;
    let on = true;
    fetch(f.url).then((r) => { if (!r.ok) throw new Error(); return r.blob(); }).then((b) => { if (on) setBlob(b); })
      .catch(() => { if (on) setError("This file could not be opened. Reload the page and try again."); });
    return () => { on = false; };
  }, [f]);
  const nav = "absolute top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/60 px-4 py-2 text-3xl text-white hover:bg-black/80";
  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-black/90" role="dialog" aria-modal="true" aria-label={f.name}>
      <div className="flex items-center gap-3 px-3 py-2 text-sm text-white">
        <span className="min-w-0 flex-1 truncate">{f.caption || f.name} <span className="text-gray-400">· {i + 1} of {files.length}</span></span>
        {f.kind === "IMAGE" && <button onClick={() => setZoom((z) => !z)} className="underline">{zoom ? "Fit to screen" : "Full size"}</button>}
        {f.contentType === "application/pdf" && <a href={f.url} target="_blank" rel="noopener noreferrer" className="underline">Open in new tab</a>}
        {canDownload && <a href={f.downloadUrl} className="underline">Download</a>}
        <button autoFocus onClick={onClose} className="rounded-lg bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25">Close ✕</button>
      </div>
      <div className="relative min-h-0 flex-1">
        {files.length > 1 && <><button aria-label="Previous" className={`${nav} left-2`} onClick={() => go(-1)}>‹</button><button aria-label="Next" className={`${nav} right-2`} onClick={() => go(1)}>›</button></>}
        {error ? <p className="p-8 text-center text-white">{error}</p>
          : f.kind === "IMAGE" ? <div key={f.id} className="h-full w-full overflow-auto"><img src={f.url} alt={f.caption || f.name} onError={() => setError("This photo could not be opened. Reload the page and try again.")} onClick={() => setZoom((z) => !z)}
            className={`mx-auto ${zoom ? "max-w-none cursor-zoom-out" : "h-full w-full cursor-zoom-in object-contain"}`} /></div>
            : f.kind === "VIDEO" ? <video key={f.id} src={f.url} poster={f.thumb || undefined} controls autoPlay playsInline onError={() => setError("This video could not be played. Reload the page, or download it.")} className="mx-auto h-full w-full object-contain" />
              : <div className="mx-auto h-full max-w-5xl overflow-auto bg-white">{blob ? <FilePreview blob={blob} fileName={f.name} contentType={f.contentType} /> : <p className="p-8 text-center text-gray-500">Opening…</p>}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Upload boxes and galleries, one per kind of file. */
export default function PlotFiles({ projectId, files, canEdit, isAdmin, myEmail, canDownload, onChange, onBusy }: {
  projectId: number; files: PlotFile[]; canEdit: boolean; isAdmin: boolean; myEmail: string; canDownload: boolean;
  onChange: (update: (old: PlotFile[]) => PlotFile[]) => void; onBusy: (busy: boolean) => void;
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [view, setView] = useState<{ list: PlotFile[]; start: number } | null>(null);
  const [drag, setDrag] = useState<FileCategory | null>(null);
  const [message, setMessage] = useState("");
  const running = useRef(false);
  const busy = jobs.some((j) => j.state !== "failed");

  // One at a time, so a slow site network isn't split between many files
  useEffect(() => {
    const job = jobs.find((j) => j.state === "waiting");
    if (!job || running.current) return;
    running.current = true;
    const patch = (p: Partial<Job>) => setJobs((o) => o.map((j) => (j.key === job.key ? { ...j, ...p } : j)));
    patch({ state: "uploading" });
    plotProjectService.upload(projectId, job.category, job.file, (pct) => patch({ pct }))
      .then((f) => {
        running.current = false;
        onChange((o) => (o.some((x) => x.id === f.id) ? o : [...o, f]));
        setJobs((o) => o.filter((j) => j.key !== job.key));
      })
      .catch((e) => { running.current = false; patch({ state: "failed", error: errorText(e), pct: 0 }); });
  }, [jobs, projectId, onChange]);

  useEffect(() => {
    onBusy(busy);
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, onBusy]);

  const add = (category: FileCategory, list: FileList | null) => {
    if (!list?.length) return;
    const fresh = Array.from(list).map((file): Job => ({ key: nextKey++, category, file, pct: 0, state: "waiting" }));
    setJobs((o) => [...o, ...fresh]);
  };
  const remove = async (f: PlotFile) => {
    if (!window.confirm(`Delete "${f.name}"? This can't be undone.`)) return;
    try { await plotProjectService.removeFile(f.id); onChange((o) => o.filter((x) => x.id !== f.id)); setMessage(""); }
    catch (e) { setMessage(errorText(e)); }
  };
  const rename = async (f: PlotFile) => {
    const caption = window.prompt("Caption for this file", f.caption || "");
    if (caption === null) return;
    try { const u = await plotProjectService.caption(f.id, caption); onChange((o) => o.map((x) => (x.id === u.id ? u : x))); setMessage(""); }
    catch (e) { setMessage(errorText(e)); }
  };

  return (
    <div className="space-y-4">
      {message && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>}
      {GROUPS.map((g) => {
        const mine = files.filter((f) => f.category === g.key);
        const ready = mine.filter((f) => f.status === "READY");
        const queue = jobs.filter((j) => j.category === g.key);
        if (!canEdit && !mine.length) return null;
        return (
          <section key={g.key} aria-label={g.label}
            onDragOver={canEdit ? (e) => { e.preventDefault(); setDrag(g.key); } : undefined}
            onDragLeave={canEdit ? () => setDrag(null) : undefined}
            onDrop={canEdit ? (e) => { e.preventDefault(); setDrag(null); add(g.key, e.dataTransfer.files); } : undefined}
            className={`rounded-xl border bg-white p-4 ${drag === g.key ? "border-arcadia-500 ring-2 ring-arcadia-200" : "border-gray-200"}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-gray-900">{g.label} <span className="font-normal text-gray-500">({mine.length})</span></h3>
                {canEdit && <p className="text-sm text-gray-500">{g.hint}</p>}
              </div>
              {canEdit && (
                <label className="cursor-pointer rounded-lg bg-arcadia-600 px-4 py-2 text-sm font-semibold text-white focus-within:ring-2 focus-within:ring-arcadia-300 hover:bg-arcadia-700">
                  + Add
                  <input type="file" multiple accept={g.accept} className="sr-only" aria-label={`Add ${g.label.toLowerCase()}`} onChange={(e) => { add(g.key, e.target.files); e.target.value = ""; }} />
                </label>
              )}
            </div>
            {queue.length > 0 && (
              <ul className="mt-3 space-y-1.5 text-sm" aria-live="polite">
                {queue.map((j) => (
                  <li key={j.key} className={`rounded-lg border px-3 py-2 ${j.state === "failed" ? "border-red-200 bg-red-50" : "border-gray-200 bg-gray-50"}`}>
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1 truncate">{j.file.name} <span className="text-gray-500">{size(j.file.size)}</span></span>
                      {j.state === "failed" ? (
                        <><button className="font-semibold text-arcadia-700 underline" onClick={() => setJobs((o) => o.map((x) => (x.key === j.key ? { ...x, state: "waiting", error: undefined } : x)))}>Try again</button>
                          <button className="text-gray-600 underline" onClick={() => setJobs((o) => o.filter((x) => x.key !== j.key))}>Remove</button></>
                      ) : <span className="text-gray-600">{j.state === "waiting" ? "Waiting" : j.pct >= 100 ? "Saving…" : `${j.pct}%`}</span>}
                    </div>
                    {j.state === "uploading" && <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-200"><div className="h-full bg-arcadia-600 transition-[width]" style={{ width: `${j.pct}%` }} /></div>}
                    {j.error && <p className="mt-1 text-red-800">{j.error}</p>}
                  </li>
                ))}
              </ul>
            )}
            {mine.length > 0 && (
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {mine.map((f) => (
                  <li key={f.id} className="overflow-hidden rounded-lg border border-gray-200">
                    <button disabled={f.status !== "READY"} onClick={() => setView({ list: ready, start: ready.findIndex((x) => x.id === f.id) })}
                      className="relative block aspect-[4/3] w-full overflow-hidden bg-gray-100 disabled:cursor-default" aria-label={`Open ${f.caption || f.name}`}>
                      {f.thumb ? <img src={f.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
                        : <span className="flex h-full flex-col items-center justify-center gap-1 p-2 text-gray-600">
                          <span className="text-3xl" aria-hidden>{f.kind === "VIDEO" ? "🎬" : "📄"}</span>
                          <span className="text-xs font-bold uppercase">{f.status === "PROCESSING" ? "Preparing video…" : f.name.split(".").pop()}</span>
                        </span>}
                      {f.kind === "VIDEO" && f.status === "READY" && <span aria-hidden className="absolute inset-0 m-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/60 pl-1 text-xl text-white">▶</span>}
                    </button>
                    <div className="p-2 text-xs">
                      <p className="truncate font-medium text-gray-800" title={f.name}>{f.caption || f.name}</p>
                      <p className="text-gray-500">{size(f.sizeBytes)} · {f.uploadedBy} · {formatDateTime(f.uploadedAt)}</p>
                      {f.status === "FAILED" && <p className="mt-1 text-amber-800">{f.statusNote}</p>}
                      <div className="mt-1 flex gap-3">
                        {canDownload && f.status !== "PROCESSING" && <a className="text-arcadia-700 underline" href={f.downloadUrl}>Download</a>}
                        {canEdit && <button className="text-arcadia-700 underline" onClick={() => void rename(f)}>Caption</button>}
                        {canEdit && (isAdmin || f.uploadedByEmail?.toLowerCase() === myEmail.toLowerCase()) && <button className="text-red-700 underline" onClick={() => void remove(f)}>Delete</button>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {!canEdit && !files.length && <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-gray-500">No photos or files added yet.</p>}
      {view && <Viewer files={view.list} start={view.start} canDownload={canDownload} onClose={() => setView(null)} />}
    </div>
  );
}
