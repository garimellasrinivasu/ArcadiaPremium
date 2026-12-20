import type { PlotProject } from "../../services/plotProjectService";
import { ReviewBadge, n, plotSizes, rs, rsShort, stars, startPrice } from "./plotCommon";

export type Diff = { text: string; ahead?: "us" | "them" };

/** How another project's number differs from ours, in words. Nothing when either side is missing. */
function diff(theirs: number | null | undefined, ours: number | null | undefined, show: (v: number) => string, lower: string, higher: string, lowerWins: boolean, percent = false): Diff | null {
  if (theirs == null || ours == null) return null;
  const d = Math.round((theirs - ours) * 100) / 100;
  if (d === 0) return { text: "Same as ours" };
  const pct = percent && ours > 0 ? Math.round((Math.abs(d) / ours) * 100) : 0;
  return { text: `${show(Math.abs(d))} ${d < 0 ? lower : higher}${pct ? ` (${pct}%)` : ""}`, ahead: d < 0 === lowerWins ? "them" : "us" };
}
export const DIFFS: Record<string, (t: PlotProject, o: PlotProject) => Diff | null> = {
  price: (t, o) => diff(t.pricePerSqYd, o.pricePerSqYd, rs, "cheaper", "costlier", true, true),
  // Depends on the plot size as well, so neither side is "ahead"
  start: (t, o) => { const d = diff(startPrice(t), startPrice(o), rsShort, "less", "more", true); return d && { text: d.text }; },
  distance: (t, o) => diff(t.distanceKm, o.distanceKm, (v) => n(v, " km"), "nearer", "farther", true),
  rating: (t, o) => diff(t.rating, o.rating, (v) => `${v} star${v === 1 ? "" : "s"}`, "lower", "higher", false),
};
export function DiffText({ d }: { d: Diff | null | undefined }) {
  if (!d) return null;
  return <span className={`text-xs font-semibold ${d.ahead === "us" ? "text-green-800" : d.ahead === "them" ? "text-amber-800" : "text-gray-600"}`}>{d.text}</span>;
}

const list = (p: PlotProject) => (p.amenities || "").split(",").map((a) => a.trim()).filter(Boolean);
/** What one project has and the other hasn't; nothing unless both lists were filled in */
export function amenityGap(t: PlotProject, o: PlotProject) {
  const a = list(t), b = list(o);
  if (!a.length || !b.length) return null;
  return { theirs: a.filter((x) => !b.includes(x)), ours: b.filter((x) => !a.includes(x)) };
}

const ROWS: { label: string; show: (p: PlotProject) => string; diff?: string }[] = [
  { label: "Price per sq yd", show: (p) => rs(p.pricePerSqYd), diff: "price" },
  { label: "Smallest plot costs", show: (p) => rsShort(startPrice(p)), diff: "start" },
  { label: "From Zaheerabad", show: (p) => n(p.distanceKm, " km"), diff: "distance" },
  { label: "Plot sizes", show: plotSizes },
  { label: "Approval", show: (p) => p.approval || "–" },
  { label: "RERA number", show: (p) => p.reraNo || "–" },
  { label: "Stage", show: (p) => p.stage || "–" },
  { label: "Total area", show: (p) => n(p.totalAcres, " acres") },
  { label: "Plots available", show: (p) => (p.plotsAvailable != null && p.totalPlots != null ? `${n(p.plotsAvailable)} of ${n(p.totalPlots)}` : n(p.plotsAvailable)) },
  { label: "Road widths", show: (p) => p.roadWidth || "–" },
  { label: "Our rating", show: (p) => stars(p.rating), diff: "rating" },
];

/** One project side by side with ours. Fits a phone screen. */
export function CompareCard({ project: t, ours: o, onOpen }: { project: PlotProject; ours: PlotProject; onOpen?: () => void }) {
  const rows = ROWS.filter((r) => r.show(t) !== "–" || r.show(o) !== "–");
  const gap = amenityGap(t, o);
  return (
    <section aria-label={`${t.name} compared with ${o.name}`} className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
      <div className="flex items-start justify-between gap-2">
        {onOpen ? <button onClick={onOpen} className="min-w-0 break-words py-1 text-left text-base font-bold text-arcadia-700 underline">{t.name}</button>
          : <h3 className="text-base font-bold text-gray-900">Compared with {o.name}</h3>}
        {onOpen && <ReviewBadge status={t.reviewStatus} />}
      </div>
      <table className="mt-2 w-full table-fixed">
        <thead><tr className="align-bottom text-left text-xs text-gray-600">
          <th className="w-[30%] pb-1 font-medium"><span className="sr-only">Detail</span></th>
          <th className="break-words pb-1 pr-2 font-semibold">{onOpen ? "This project" : t.name}</th>
          <th className="break-words rounded-t bg-arcadia-50 px-2 pb-1 pt-1 font-semibold text-arcadia-800">{o.name}</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-gray-100 align-top">
              <th className="py-1.5 pr-2 text-left text-xs font-normal text-gray-600">{r.label}</th>
              <td className="break-words py-1.5 pr-2 font-medium text-gray-900">{r.show(t)}{r.diff && <span className="block"><DiffText d={DIFFS[r.diff](t, o)} /></span>}</td>
              <td className="break-words bg-arcadia-50 px-2 py-1.5 text-gray-900">{r.show(o)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {gap && (gap.theirs.length > 0 || gap.ours.length > 0) && (
        <div className="mt-3 space-y-1 border-t border-gray-100 pt-2">
          {gap.theirs.length > 0 && <p><b className="text-amber-800">Only they have:</b> {gap.theirs.join(", ")}</p>}
          {gap.ours.length > 0 && <p><b className="text-green-800">Only we have:</b> {gap.ours.join(", ")}</p>}
        </div>
      )}
    </section>
  );
}

/** The answer first: where our price stands */
export function CompareSummary({ ours: o, others }: { ours: PlotProject; others: PlotProject[] }) {
  const prices = others.map((p) => p.pricePerSqYd).filter((v): v is number => v != null);
  const avg = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null;
  const ourPrice = o.pricePerSqYd;
  const gap = avg != null && ourPrice != null ? ourPrice - avg : null;
  return (
    <div className="rounded-xl border border-arcadia-200 bg-arcadia-50 p-4 text-sm text-gray-800">
      <p className="font-bold text-arcadia-900">{others.length} project{others.length === 1 ? "" : "s"} compared with {o.name}</p>
      {ourPrice == null ? <p className="mt-1">Add the price of {o.name} to see price differences.</p> : gap == null ? <p className="mt-1">No prices added for the other projects yet.</p> : (
        <p className="mt-1">Our price is {rs(ourPrice)} per sq yd. The others average {rs(avg)}, so we are {gap === 0 ? "at the same price" : `${rs(Math.abs(gap))} ${gap > 0 ? "costlier" : "cheaper"}`}. {prices.filter((v) => v < ourPrice).length} of {prices.length} {prices.length === 1 ? "is" : "are"} cheaper than us.</p>
      )}
      <p className="mt-1 text-xs"><b className="text-green-800">Green</b>: we are ahead. <b className="text-amber-800">Orange</b>: they are ahead.</p>
    </div>
  );
}
