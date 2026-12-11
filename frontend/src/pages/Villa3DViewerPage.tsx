import { useEffect, useRef, useState } from "react";
import type { VillaModel, ViewName } from "../components/villa3d/VillaViewer";
import type { VillaViewer } from "../components/villa3d/VillaViewer";

// model.json + floor textures of every villa type, exported from the floor plans
const ASSETS = import.meta.glob("../assets/villa3d/*/*.{json,webp}", { query: "?url", import: "default", eager: true }) as Record<string, string>;
const url = (slug: string, file: string) => ASSETS[`../assets/villa3d/${slug}/${file}`];

const VILLAS = [
  { slug: "167-east", label: "167 Sq.Yd · East Facing" },
  { slug: "167-west", label: "167 Sq.Yd · West Facing" },
].filter((v) => url(v.slug, "model.json"));

const VIEWS: [ViewName, string][] = [["front", "Road side"], ["back", "Rear side"], ["top", "Top view"], ["close", "Close-up"]];

export default function Villa3DViewerPage() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<VillaViewer | null>(null);
  const [slug, setSlug] = useState(VILLAS[0]?.slug ?? "");
  const [model, setModel] = useState<VillaModel | null>(null);
  const [floor, setFloor] = useState<number | "all">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [full, setFull] = useState(false);
  const [evening, setEvening] = useState(true);

  useEffect(() => {
    let v: VillaViewer | null = null, dead = false;
    import("../components/villa3d/VillaViewer").then(({ VillaViewer }) => {
      if (dead || !host.current) return;
      v = new VillaViewer(host.current); viewer.current = v;
      setSlug((s) => s + "");   // trigger first load
    });
    return () => { dead = true; v?.dispose(); viewer.current = null; };
  }, []);

  useEffect(() => {
    if (!slug) return;
    let dead = false;
    (async () => {
      setLoading(true); setError("");
      try {
        const m: VillaModel = await (await fetch(url(slug, "model.json"))).json();
        for (let t = 0; !viewer.current && t < 100; t++) await new Promise((r) => setTimeout(r, 50));
        if (dead || !viewer.current) return;
        await viewer.current.load(m, (f) => url(slug, f));
        if (dead) return;
        setModel(m); setFloor("all");
      } catch (e) {
        if (!dead) setError("Could not load the 3D model.");
        console.error(e);
      } finally { if (!dead) setLoading(false); }
    })();
    return () => { dead = true; };
  }, [slug]);

  const pickFloor = (f: number | "all") => { setFloor(f); viewer.current?.setFloor(f); viewer.current?.setView(f === "all" ? "front" : "top"); };

  const btn = (on: boolean) =>
    `px-3 py-1.5 rounded-full text-sm border transition ${on ? "bg-[#163B2A] text-white border-[#163B2A]" : "bg-white text-[#163B2A] border-[#b08a4a] hover:bg-[#f6f1e7]"}`;

  return (
    <div className={full ? "fixed inset-0 z-50 bg-[#dfe7ee]" : "-m-4 md:-m-8"}>
      <div className="relative w-full" style={{ height: full ? "100vh" : "calc(100vh - 64px)", minHeight: 480 }}>
        <div ref={host} className="absolute inset-0" />
        <div className="absolute left-3 top-3 right-3 md:right-auto md:max-w-[560px] bg-white/90 backdrop-blur rounded-xl shadow p-3 text-[#163B2A]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold">Villa 3D Viewer</span>
            <select value={slug} onChange={(e) => setSlug(e.target.value)} className="border border-[#b08a4a] rounded-lg px-2 py-1 text-sm bg-white">
              {VILLAS.map((v) => <option key={v.slug} value={v.slug}>{v.label}</option>)}
            </select>
            <button className={btn(full)} onClick={() => setFull(!full)}>{full ? "Exit full screen" : "Full screen"}</button>
            {floor === "all" && model && (
              <button className={btn(false)} onClick={() => { setEvening(!evening); viewer.current?.setEvening(!evening); }}>{evening ? "☀ Day" : "🌙 Evening"}</button>
            )}
          </div>
          {model && (
            <>
              <div className="flex flex-wrap gap-1.5 mt-2">
                <button className={btn(floor === "all")} onClick={() => pickFloor("all")}>Whole villa</button>
                {model.floors.map((f, i) => <button key={i} className={btn(floor === i)} onClick={() => pickFloor(i)}>{f.name}</button>)}
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {VIEWS.map(([v, t]) => <button key={v} className={btn(false)} onClick={() => viewer.current?.setView(v)}>{t}</button>)}
              </div>
            </>
          )}
          <div className="text-xs text-gray-600 mt-2">Drag to rotate · scroll / pinch to zoom · right-drag (two fingers) to move</div>
        </div>
        {loading && <div className="absolute inset-0 flex items-center justify-center pointer-events-none"><div className="bg-white/90 rounded-lg px-4 py-2 shadow text-[#163B2A]">Loading 3D model…</div></div>}
        {error && <div className="absolute inset-0 flex items-center justify-center"><div className="bg-white rounded-lg px-4 py-2 shadow text-red-700">{error}</div></div>}
        <div className="absolute right-3 bottom-3 text-[11px] text-gray-600 bg-white/80 rounded px-2 py-1 max-w-[340px]">
          Artistic impression for illustration only. Furniture and finishes are indicative. Dimensions as per approved plan.
        </div>
      </div>
    </div>
  );
}
