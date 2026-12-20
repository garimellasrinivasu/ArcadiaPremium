import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDownloadEnabled } from "../components/ViewOnlyWrapper";
import PlotDetail from "../components/plots/PlotDetail";
import { CompareCard, CompareSummary, DIFFS, DiffText, amenityGap } from "../components/plots/PlotCompare";
import PlotForm from "../components/plots/PlotForm";
import { APPROVALS, GROUPS, ProjectBadge, REVIEW, STAGES, mapUrl, n, plotSizes, rs, rsShort, stars, startPrice } from "../components/plots/plotCommon";
import { authService } from "../services/authService";
import { errorText, plotProjectService, type PlotProject, type PlotRow, type ReviewStatus } from "../services/plotProjectService";
import type { User } from "../types/user";
import { formatDate } from "../utils/date";
import { downloadXlsxBook } from "../utils/sheetjs";

const PAGE = "PLOT_PROJECTS";
const select = "min-w-0 flex-1 sm:flex-none rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm";

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-sm text-gray-600">{label}</p>
      <p className="mt-0.5 text-2xl font-bold text-gray-900">{value}</p>
      {note && <p className="text-xs text-gray-500">{note}</p>}
    </div>
  );
}

const COLS: { key: string; label: string; right?: boolean; value: (r: PlotRow) => string | number | null | undefined; show: (r: PlotRow) => string }[] = [
  { key: "developer", label: "Developer", value: (r) => r.project.developer, show: (r) => r.project.developer || "–" },
  { key: "distance", label: "Km from Zaheerabad", right: true, value: (r) => r.project.distanceKm, show: (r) => n(r.project.distanceKm) },
  { key: "price", label: "₹ per sq yd", right: true, value: (r) => r.project.pricePerSqYd, show: (r) => n(r.project.pricePerSqYd) },
  { key: "start", label: "Smallest plot costs", right: true, value: (r) => startPrice(r.project), show: (r) => rsShort(startPrice(r.project)) },
  { key: "sizes", label: "Plot sizes", right: true, value: (r) => r.project.minPlotSize, show: (r) => plotSizes(r.project) },
  { key: "acres", label: "Acres", right: true, value: (r) => r.project.totalAcres, show: (r) => n(r.project.totalAcres) },
  { key: "plots", label: "Plots", right: true, value: (r) => r.project.totalPlots, show: (r) => n(r.project.totalPlots) },
  { key: "left", label: "Available", right: true, value: (r) => r.project.plotsAvailable, show: (r) => n(r.project.plotsAvailable) },
  { key: "approval", label: "Approval", value: (r) => r.project.approval, show: (r) => r.project.approval || "–" },
  { key: "stage", label: "Stage", value: (r) => r.project.stage, show: (r) => r.project.stage || "–" },
  { key: "rating", label: "Rating", value: (r) => r.project.rating, show: (r) => stars(r.project.rating) },
  { key: "visited", label: "Visited", value: (r) => r.project.visitDate, show: (r) => formatDate(r.project.visitDate, "–") },
];

/** Plotting projects near Zaheerabad visited by our sales team: dashboard, comparison and site visit records. */
export default function PlotProjectsPage() {
  const [params, setParams] = useSearchParams();
  const openId = Number(params.get("project")) || null;
  const [user, setUser] = useState<User | null>(null);
  const [rows, setRows] = useState<PlotRow[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<PlotProject | "new" | null>(null);
  const [uploading, setUploading] = useState(false);
  const [q, setQ] = useState("");
  const [review, setReview] = useState("");
  const [approval, setApproval] = useState("");
  const [stage, setStage] = useState("");
  const [layout, setLayout] = useState<"cards" | "table">("cards");
  const [sort, setSort] = useState<{ key: string; down: boolean }>({ key: "", down: false });
  const canDownload = useDownloadEnabled();

  const load = useCallback(() => {
    setError("");
    plotProjectService.list().then(setRows).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => { authService.getCurrentUser().then(setUser).catch(() => {}); }, []);
  useEffect(() => { load(); }, [openId, load]);

  const isAdmin = user?.role?.name === "ADMIN";
  const canEdit = isAdmin || !!user?.allowedPages?.includes(PAGE);
  const open = (id: number | null) => {
    if (!id && uploading && !window.confirm("Files are still uploading. Leave this project? Files not yet uploaded will be lost.")) return;
    setUploading(false);
    setParams(id ? { project: String(id) } : {});
    window.scrollTo(0, 0);
  };

  const shown = useMemo(() => {
    const text = q.trim().toLowerCase();
    const list = (rows || []).filter(({ project: p }) =>
      (!text || [p.name, p.developer, p.location].some((x) => x?.toLowerCase().includes(text)))
      && (!review || p.reviewStatus === review) && (!approval || p.approval === approval) && (!stage || p.stage === stage));
    const col = sort.key === "name" ? (r: PlotRow) => r.project.name : COLS.find((c) => c.key === sort.key)?.value;
    if (!col) return list;
    return [...list].sort((a, b) => {
      const x = col(a), y = col(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // blanks always last
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * (sort.down ? -1 : 1);
    });
  }, [rows, q, review, approval, stage, sort]);

  // Our own project is the reference: always part of the comparison, never counted as a visited one
  const ours = rows?.find((r) => r.project.ourProject);
  const others = useMemo(() => shown.filter((r) => !r.project.ourProject), [shown]);
  const withOurs = useMemo(() => (ours ? [ours, ...others] : others), [ours, others]);
  const bars = useMemo(() => withOurs.filter((r) => r.project.pricePerSqYd).sort((a, b) => a.project.pricePerSqYd! - b.project.pricePerSqYd!), [withOurs]);
  const barMax = bars.length ? bars[bars.length - 1].project.pricePerSqYd! : 0;
  const priced = useMemo(() => others.filter((r) => r.project.pricePerSqYd).sort((a, b) => a.project.pricePerSqYd! - b.project.pricePerSqYd!), [others]);
  const top = priced.length ? priced[priced.length - 1].project.pricePerSqYd! : 0;
  const average = priced.length ? priced.reduce((s, r) => s + r.project.pricePerSqYd!, 0) / priced.length : null;
  const nearest = others.filter((r) => r.project.distanceKm != null).sort((a, b) => a.project.distanceKm! - b.project.distanceKm!)[0];
  const countOf = (s: ReviewStatus) => others.filter((r) => r.project.reviewStatus === s).length;

  const exportExcel = async () => {
    const head = ["Project", "Our project", "Developer", "Location", "Km from Zaheerabad", "Visited", "Stage", "Price per sq yd", "Smallest plot (sq yd)", "Largest plot (sq yd)", "Smallest plot costs",
      "Acres", "Total plots", "Available", "Approval", "Approval no", "RERA no", "Roads", "Amenities", "Connectivity", "Work done", "Other charges", "Offers", "Contact", "Phone",
      "Rating", "Good points", "Weak points", "Remarks", "Review", "Review note", "Map", ...GROUPS.map((g) => g.label)];
    const body = withOurs.map(({ project: p, fileCounts }) => [p.name, p.ourProject ? "Yes" : null, p.developer, p.location, p.distanceKm, formatDate(p.visitDate), p.stage, p.pricePerSqYd, p.minPlotSize, p.maxPlotSize, startPrice(p),
      p.totalAcres, p.totalPlots, p.plotsAvailable, p.approval, p.approvalNo, p.reraNo, p.roadWidth, p.amenities, p.connectivity, p.developmentStatus, p.otherCharges, p.offers, p.contactName, p.contactPhone,
      p.rating, p.strengths, p.weaknesses, p.remarks, p.ourProject ? null : REVIEW[p.reviewStatus].label, p.reviewNote, mapUrl(p), ...GROUPS.map((g) => fileCounts[g.key] || 0)].map((x) => x ?? null));
    const sheets = [{ name: "Projects", rows: [head, ...body] }];
    if (ours && others.length) {
      const o = ours.project;
      sheets.push({ name: "Compared with ours", rows: [
        ["Project", "Price per sq yd", `Price of ${o.name}`, "Price against ours", "Smallest plot against ours", "Distance against ours", "Rating against ours", "Only they have", "Only we have"],
        ...others.map(({ project: p }) => [p.name, p.pricePerSqYd ?? null, o.pricePerSqYd ?? null, ...["price", "start", "distance", "rating"].map((k) => DIFFS[k](p, o)?.text ?? null),
          amenityGap(p, o)?.theirs.join(", ") || null, amenityGap(p, o)?.ours.join(", ") || null]),
      ] });
    }
    try { await downloadXlsxBook(`Plotting Projects near Zaheerabad - ${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}.xlsx`, sheets); }
    catch { setError("The Excel file could not be made. Please try again."); }
  };
  const th = (key: string, label: string, right?: boolean) => (
    <th key={key} aria-sort={sort.key === key ? (sort.down ? "descending" : "ascending") : undefined} className={`whitespace-nowrap px-3 py-2 ${right ? "text-right" : "text-left"}`}>
      <button className="font-semibold hover:underline" onClick={() => setSort((s) => ({ key, down: s.key === key && !s.down }))}>{label}{sort.key === key ? (sort.down ? " ↓" : " ↑") : ""}</button>
    </th>
  );

  if (form) {
    return <div className="mx-auto max-w-5xl p-4"><PlotForm project={form === "new" ? null : form} onCancel={() => setForm(null)} onSaved={(p) => { setForm(null); open(p.id); }} /></div>;
  }
  if (openId) {
    return <div className="mx-auto max-w-7xl p-4"><PlotDetail key={openId} id={openId} ours={ours?.project} onOursChanged={load} canEdit={canEdit} isAdmin={isAdmin} myEmail={user?.email || ""} canDownload={canDownload} onEdit={setForm} onBack={() => open(null)} onBusy={setUploading} /></div>;
  }
  const filtered = !!(q || review || approval || stage);

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-xl font-bold text-gray-900">Plotting Projects Survey</h1>
          <p className="text-sm text-gray-600">Projects near Zaheerabad visited by our sales team</p>
        </div>
        {canDownload && shown.length > 0 && <button onClick={() => void exportExcel()} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">⬇ Excel</button>}
        {canEdit && <button onClick={() => setForm("new")} className="rounded-lg bg-arcadia-600 px-4 py-2 text-sm font-semibold text-white hover:bg-arcadia-700">+ Add project</button>}
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error} <button className="font-semibold underline" onClick={load}>Try again</button></p>}
      {!rows ? (!error && <p className="text-gray-500">Loading…</p>) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center">
          <p className="font-semibold text-gray-800">No projects added yet</p>
          <p className="mt-1 text-sm text-gray-600">{canEdit ? "Add the first site visit. Photos, videos and brochures go in right after the details." : "Projects will show here once the sales team adds them."}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <input type="search" aria-label="Search" placeholder="Search name, developer, village" value={q} onChange={(e) => setQ(e.target.value)} className="w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm sm:w-auto sm:flex-1" />
            <select aria-label="Review" className={select} value={review} onChange={(e) => setReview(e.target.value)}><option value="">All reviews</option>{Object.entries(REVIEW).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}</select>
            <select aria-label="Approval" className={select} value={approval} onChange={(e) => setApproval(e.target.value)}><option value="">All approvals</option>{APPROVALS.map((a) => <option key={a}>{a}</option>)}</select>
            <select aria-label="Stage" className={select} value={stage} onChange={(e) => setStage(e.target.value)}><option value="">All stages</option>{STAGES.map((a) => <option key={a}>{a}</option>)}</select>
            {filtered && <button className="px-2 text-sm font-semibold text-arcadia-700 underline" onClick={() => { setQ(""); setReview(""); setApproval(""); setStage(""); }}>Clear</button>}
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Projects visited" value={String(others.length)} note={filtered ? `of ${rows.length - (ours ? 1 : 0)} in all` : `${countOf("TO_REVIEW")} to review`} />
            <Tile label="Shortlisted" value={String(countOf("SHORTLISTED"))} note={`${countOf("ON_HOLD")} on hold, ${countOf("REJECTED")} not suitable`} />
            <Tile label="Average price per sq yd" value={average == null ? "–" : rs(Math.round(average))} note={priced.length ? `${rs(priced[0].project.pricePerSqYd)} to ${rs(top)}${ours?.project.pricePerSqYd ? `, ours ${rs(ours.project.pricePerSqYd)}` : ""}` : "No prices added yet"} />
            <Tile label="Nearest to Zaheerabad" value={nearest ? n(nearest.project.distanceKm, " km") : "–"} note={nearest?.project.name} />
          </div>
          {bars.length > 1 && (
            <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h2 className="font-bold text-gray-900">Price per sq yd, lowest first</h2>
              <ul className="mt-3 space-y-0.5">
                {bars.map(({ project: p }) => (
                  <li key={p.id}>
                    <button onClick={() => open(p.id)} title={`${p.name}: ${rs(p.pricePerSqYd)} per sq yd${p.distanceKm != null ? `, ${n(p.distanceKm)} km away` : ""}${p.approval ? `, ${p.approval}` : ""}`}
                      className="group flex w-full flex-wrap items-center gap-x-3 rounded py-1 sm:flex-nowrap text-left text-sm hover:bg-gray-50">
                      <span className={`w-full shrink-0 truncate text-gray-800 sm:w-52 ${p.ourProject ? "font-bold" : ""}`}>{p.name}{p.ourProject && " (ours)"}</span>
                      <span className="flex flex-1 items-center gap-2">
                        <span className={`h-4 rounded-r ${p.ourProject ? "bg-arcadia-900" : "bg-arcadia-500 group-hover:bg-arcadia-600"}`} style={{ width: `calc((100% - 5.5rem) * ${p.pricePerSqYd! / barMax})` }} />
                        <span className="text-gray-800">{rs(p.pricePerSqYd)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {withOurs.length > bars.length && <p className="mt-2 text-xs text-gray-500">{withOurs.length - bars.length} without a price not shown</p>}
            </section>
          )}
          <div className="flex items-center gap-2">
            <h2 className="flex-1 font-bold text-gray-900">Projects</h2>
            {(["cards", "table"] as const).map((l) => (
              <button key={l} aria-pressed={layout === l} onClick={() => setLayout(l)} className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${layout === l ? "border-arcadia-600 bg-arcadia-50 text-arcadia-800" : "border-gray-300 bg-white text-gray-600"}`}>{l === "cards" ? "Cards" : ours ? "Compare with ours" : "Compare table"}</button>
            ))}
          </div>
          {(layout === "cards" ? shown : others).length === 0 && filtered ? <p className="rounded-xl border border-dashed border-gray-300 p-8 text-center text-gray-600">No projects match these filters.</p> : layout === "cards" ? (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {(shown.some((r) => r.project.ourProject) ? withOurs : shown).map(({ project: p, fileCounts, cover }) => (
                <li key={p.id}>
                  <button onClick={() => open(p.id)} className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-left hover:border-arcadia-400 hover:shadow-md">
                    <span className="block aspect-[16/9] w-full bg-gray-100">{cover ? <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-sm text-gray-500">No photos yet</span>}</span>
                    <span className="flex w-full flex-1 flex-col gap-1.5 p-3 text-sm">
                      <span className="flex items-start justify-between gap-2"><span className="min-w-0 break-words text-base font-bold text-gray-900">{p.name}</span><ProjectBadge project={p} /></span>
                      <span className="text-gray-600">{[p.developer, p.location].filter(Boolean).join(" · ") || "Location not added"}</span>
                      <span className="grid grid-cols-2 gap-x-3 gap-y-1 text-gray-800">
                        <span><b>{rs(p.pricePerSqYd)}</b>{p.pricePerSqYd != null && " / sq yd"}</span><span>{p.distanceKm != null ? `${n(p.distanceKm)} km away` : "Distance –"}</span>
                        <span>{plotSizes(p)}</span><span>{p.approval || "Approval –"}</span>
                      </span>
                      <span className="mt-auto flex justify-between gap-2 pt-1 text-xs text-gray-500">
                        <span>{GROUPS.filter((g) => fileCounts[g.key]).map((g) => `${fileCounts[g.key]} ${g.short}${fileCounts[g.key] === 1 ? "" : "s"}`).join(", ") || "No files"}</span>
                        {p.rating ? <span className="whitespace-nowrap text-amber-600" aria-label={`Rated ${p.rating} out of 5`}>{stars(p.rating)}</span> : null}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : ours && others.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-gray-700">Only {ours.project.name} is added so far. Each project added after a site visit will show here against {ours.project.name}.</p>
          ) : (
            <>
            {ours && <CompareSummary ours={ours.project} others={others.map((r) => r.project)} />}
            {!ours && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{isAdmin ? "To compare with our own project, open it and choose “Set as our project”." : "Our own project isn't chosen yet. An Admin can set it."}</p>}
            {ours && <div className="space-y-3 md:hidden">{others.map((r) => <CompareCard key={r.project.id} project={r.project} ours={ours.project} onOpen={() => open(r.project.id)} />)}</div>}
            <div className={`overflow-x-auto rounded-xl border border-gray-200 bg-white ${ours ? "hidden md:block" : ""}`}>
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700"><tr>{th("name", "Project")}{COLS.map((c) => th(c.key, c.label, c.right))}<th className="px-3 py-2 text-left font-semibold">Review</th></tr></thead>
                <tbody>
                  {withOurs.map((r) => (
                    <tr key={r.project.id} className={`border-t border-gray-100 align-top ${r.project.ourProject ? "bg-arcadia-50 font-semibold" : "hover:bg-gray-50"}`}>
                      <td className="px-3 py-2"><button className="min-w-[9rem] text-left font-semibold text-arcadia-700 hover:underline" onClick={() => open(r.project.id)}>{r.project.name}</button></td>
                      {COLS.map((c) => <td key={c.key} className={`whitespace-nowrap px-3 py-2 ${c.right ? "text-right tabular-nums" : ""}`}>{c.show(r)}{ours && !r.project.ourProject && DIFFS[c.key] && <span className="block"><DiffText d={DIFFS[c.key](r.project, ours.project)} /></span>}</td>)}
                      <td className="px-3 py-2"><ProjectBadge project={r.project} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
