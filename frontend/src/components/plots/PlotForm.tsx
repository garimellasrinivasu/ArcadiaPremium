import { useState, type ReactNode } from "react";
import { errorText, plotProjectService, type PlotProject } from "../../services/plotProjectService";
import { AMENITIES, APPROVALS, STAGES, kmFromZaheerabad } from "./plotCommon";

const input = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm focus:border-arcadia-500 focus:outline-none focus:ring-1 focus:ring-arcadia-500";
const NUMBERS = ["distanceKm", "totalAcres", "totalPlots", "plotsAvailable", "minPlotSize", "maxPlotSize", "pricePerSqYd"] as const;
type Values = Record<string, string>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-gray-200 bg-white p-4">
      <legend className="px-1 text-sm font-bold text-gray-800">{title}</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

/** Site visit form: only the project name is needed to save, the rest can be added later. */
export default function PlotForm({ project, onSaved, onCancel }: { project: PlotProject | null; onSaved: (p: PlotProject) => void; onCancel: () => void }) {
  const [v, setV] = useState<Values>(() => {
    const out: Values = { visitDate: project ? "" : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) };
    if (project) Object.entries(project).forEach(([k, x]) => { out[k] = x == null ? "" : String(x); });
    return out;
  });
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [gpsNote, setGpsNote] = useState("");
  const set = (k: string, x: string) => setV((o) => ({ ...o, [k]: x }));
  const chosen = new Set((v.amenities || "").split(",").map((s) => s.trim()).filter(Boolean));
  const toggle = (a: string) => { const s = new Set(chosen); if (s.has(a)) s.delete(a); else s.add(a); set("amenities", [...s].join(", ")); };

  const field = (k: string, label: string, opts: { wide?: boolean; area?: boolean; type?: string; unit?: string; list?: string[]; ph?: string } = {}) => (
    <label className={`block text-sm ${opts.wide ? "sm:col-span-2 lg:col-span-3" : ""}`}>
      <span className="mb-1 block font-medium text-gray-700">{label}{opts.unit && <span className="font-normal text-gray-500"> ({opts.unit})</span>}</span>
      {opts.list ? (
        <select className={input} value={v[k] || ""} onChange={(e) => set(k, e.target.value)}>
          <option value="">Choose…</option>{opts.list.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : opts.area ? (
        <textarea className={input} rows={2} value={v[k] || ""} placeholder={opts.ph} onChange={(e) => set(k, e.target.value)} />
      ) : (
        <input className={input} type={opts.type || "text"} inputMode={opts.type === "number" ? "decimal" : undefined} min={opts.type === "number" ? 0 : undefined} step="any"
          value={v[k] || ""} placeholder={opts.ph} onChange={(e) => set(k, e.target.value)} />
      )}
    </label>
  );

  const locate = () => {
    if (!navigator.geolocation) { setGpsNote("This browser can't read the location. Paste a Google Maps link instead."); return; }
    setLocating(true); setGpsNote("");
    navigator.geolocation.getCurrentPosition((pos) => {
      const lat = +pos.coords.latitude.toFixed(6), lng = +pos.coords.longitude.toFixed(6);
      const km = kmFromZaheerabad(lat, lng);
      setV((o) => ({ ...o, latitude: String(lat), longitude: String(lng), distanceKm: o.distanceKm || String(km) }));
      setGpsNote(`Location saved, about ${km} km from Zaheerabad in a straight line. Change the distance below to the road distance if you know it.`);
      setLocating(false);
    }, () => { setGpsNote("Location was not allowed or not found. Paste a Google Maps link instead."); setLocating(false); }, { enableHighAccuracy: true, timeout: 20000 });
  };

  const save = async () => {
    if (!v.name?.trim()) { setError("Enter the project name"); return; }
    const body: Record<string, unknown> = {};
    Object.entries(v).forEach(([k, x]) => { body[k] = x.trim() === "" ? null : x.trim(); });
    for (const k of [...NUMBERS, "latitude", "longitude", "rating"]) if (body[k] != null) body[k] = Number(body[k]);
    for (const k of ["totalPlots", "plotsAvailable"]) if (body[k] != null && !Number.isInteger(body[k])) { setError("Number of plots must be a whole number"); return; }
    // The review and who saved it are set by the server
    for (const k of ["id", "reviewStatus", "reviewNote", "reviewedBy", "reviewedAt", "createdBy", "createdAt", "updatedBy", "updatedAt"]) delete body[k];
    setSaving(true); setError("");
    try { onSaved(await plotProjectService.save(project?.id ?? null, body as Partial<PlotProject>)); }
    catch (e) { setError(errorText(e)); setSaving(false); }
  };

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div>
        <h2 className="text-lg font-bold text-gray-900">{project ? `Edit ${project.name}` : "Add a visited project"}</h2>
        <p className="text-sm text-gray-600">Only the project name is needed to save. {project ? "" : "You can add photos, videos and brochures on the next screen."}</p>
      </div>
      <Section title="Project">
        {field("name", "Project name *")}
        {field("developer", "Developer / company")}
        {field("visitDate", "Visited on", { type: "date" })}
        {field("stage", "Stage", { list: STAGES })}
        {field("contactName", "Their sales contact")}
        {field("contactPhone", "Contact phone", { type: "tel" })}
      </Section>
      <Section title="Location">
        {field("location", "Village / area", { ph: "Example: village, mandal" })}
        {field("distanceKm", "Distance from Zaheerabad", { type: "number", unit: "km" })}
        {field("mapLink", "Google Maps link", { type: "url", ph: "https://maps.app.goo.gl/…" })}
        <div className="text-sm sm:col-span-2 lg:col-span-3">
          <button type="button" onClick={locate} disabled={locating} className="rounded-lg border border-arcadia-300 bg-arcadia-50 px-3 py-2 font-semibold text-arcadia-800 hover:bg-arcadia-100 disabled:opacity-60">
            {locating ? "Finding location…" : "📍 I'm at the site: save this location"}
          </button>
          {v.latitude && <span className="ml-2 text-gray-600">{v.latitude}, {v.longitude} <button type="button" className="ml-1 text-red-700 underline" onClick={() => { setV((o) => ({ ...o, latitude: "", longitude: "" })); setGpsNote(""); }}>Remove</button></span>}
          {gpsNote && <p className="mt-1 text-gray-600" role="status">{gpsNote}</p>}
        </div>
        {field("connectivity", "Connectivity and nearby places", { wide: true, area: true, ph: "Highway, NIMZ, railway station, schools, hospitals and distances" })}
      </Section>
      <Section title="Size and price">
        {field("totalAcres", "Total area", { type: "number", unit: "acres" })}
        {field("totalPlots", "Total plots", { type: "number" })}
        {field("plotsAvailable", "Plots still available", { type: "number" })}
        {field("minPlotSize", "Smallest plot", { type: "number", unit: "sq yd" })}
        {field("maxPlotSize", "Largest plot", { type: "number", unit: "sq yd" })}
        {field("pricePerSqYd", "Price per sq yd", { type: "number", unit: "₹, as quoted" })}
        {field("otherCharges", "Other charges", { wide: true, ph: "Corner, road facing, development, registration, maintenance" })}
        {field("offers", "Offers and payment plan", { wide: true, area: true })}
      </Section>
      <Section title="Approvals">
        {field("approval", "Approval", { list: APPROVALS })}
        {field("approvalNo", "Approval number")}
        {field("reraNo", "RERA number")}
      </Section>
      <Section title="On the site">
        <div className="text-sm sm:col-span-2 lg:col-span-3">
          <span className="mb-1.5 block font-medium text-gray-700">Amenities (tap what you saw or what they promise)</span>
          <div className="flex flex-wrap gap-2">
            {AMENITIES.map((a) => (
              <button key={a} type="button" aria-pressed={chosen.has(a)} onClick={() => toggle(a)}
                className={`rounded-full border px-3 py-1.5 ${chosen.has(a) ? "border-arcadia-600 bg-arcadia-600 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`}>{chosen.has(a) ? "✓ " : ""}{a}</button>
            ))}
          </div>
        </div>
        {field("roadWidth", "Road widths", { ph: "Example: 40 ft main, 33 ft internal" })}
        {field("developmentStatus", "Work done so far", { wide: true, area: true, ph: "What is finished, what is going on, what is not started" })}
      </Section>
      <Section title="Our view">
        <div className="text-sm sm:col-span-2 lg:col-span-3">
          <span className="mb-1 block font-medium text-gray-700">Overall rating</span>
          <div className="flex items-center gap-1" role="group" aria-label="Overall rating">
            {[1, 2, 3, 4, 5].map((s) => (
              <button key={s} type="button" aria-label={`${s} out of 5`} aria-pressed={v.rating === String(s)} onClick={() => set("rating", v.rating === String(s) ? "" : String(s))}
                className={`px-1 text-3xl leading-none ${Number(v.rating || 0) >= s ? "text-amber-500" : "text-gray-300"}`}>★</button>
            ))}
          </div>
        </div>
        {field("strengths", "Good points", { wide: true, area: true })}
        {field("weaknesses", "Weak points", { wide: true, area: true })}
        {field("remarks", "Remarks for review", { wide: true, area: true })}
      </Section>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-gray-200 bg-white/95 px-1 py-3">
        <button type="button" onClick={onCancel} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">Cancel</button>
        <button type="submit" disabled={saving} className="rounded-lg bg-arcadia-600 px-5 py-2 text-sm font-semibold text-white hover:bg-arcadia-700 disabled:opacity-60">
          {saving ? "Saving…" : project ? "Save changes" : "Save and add photos"}
        </button>
      </div>
    </form>
  );
}
