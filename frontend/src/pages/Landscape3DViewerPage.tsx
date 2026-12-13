import { useEffect, useRef, useState } from "react";
import type { SiteModel, SiteViewer } from "../components/site3d/SiteViewer";
import modelUrl from "../assets/site3d/model.json?url";
import groundUrl from "../assets/site3d/ground.webp";
import eastUrl from "../assets/villa3d/167-east/model.json?url";
import westUrl from "../assets/villa3d/167-west/model.json?url";
import type { VillaModel } from "../components/villa3d/VillaViewer";

const PLACES = ["Central Park", "Clubhouse", "Park A", "Park B", "Park C", "Park D", "Park E", "Park F", "Park G", "Park H"];

export default function Landscape3DViewerPage() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<SiteViewer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [full, setFull] = useState(false);
  const [labels, setLabels] = useState(true);
  const [plot, setPlot] = useState("");
  const [plotMsg, setPlotMsg] = useState("");

  useEffect(() => {
    let v: SiteViewer | null = null, dead = false;
    (async () => {
      try {
        const json = <T,>(u: string) => fetch(u).then((r) => r.json() as Promise<T>);
        const [{ SiteViewer }, m, east, west] = await Promise.all([
          import("../components/site3d/SiteViewer"),
          json<SiteModel>(modelUrl), json<VillaModel>(eastUrl), json<VillaModel>(westUrl),
        ]);
        if (dead || !host.current) return;
        v = new SiteViewer(host.current); viewer.current = v;
        await v.load(m, groundUrl, { east, west });
      } catch (e) {
        if (!dead) setError("Could not load the 3D layout.");
        console.error(e);
      } finally { if (!dead) setLoading(false); }
    })();
    return () => { dead = true; v?.dispose(); viewer.current = null; };
  }, []);

  const find = () => {
    if (!plot.trim()) return;
    setPlotMsg(viewer.current?.findPlot(plot) ? "" : `Plot ${plot} not found on the layout`);
  };

  const btn = (on: boolean) =>
    `px-3 py-1.5 rounded-full text-sm border transition ${on ? "bg-[#163B2A] text-white border-[#163B2A]" : "bg-white text-[#163B2A] border-[#b08a4a] hover:bg-[#f6f1e7]"}`;

  return (
    <div className={full ? "fixed inset-0 z-50 bg-[#dfe7ee]" : "-m-4 md:-m-8"}>
      <div className="relative w-full" style={{ height: full ? "100vh" : "calc(100vh - 64px)", minHeight: 480 }}>
        <div ref={host} className="absolute inset-0" />
        <div className="absolute left-3 top-3 right-3 md:right-auto bg-white/90 backdrop-blur rounded-xl shadow px-3 py-2 text-[#163B2A]"
          title="Drag to rotate · scroll / pinch to zoom · right-drag (two fingers) to move · click a name to zoom in">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold hidden sm:inline">Landscape 3D Viewer</span>
            <button className={btn(full)} onClick={() => setFull(!full)}>{full ? "Exit full screen" : "Full screen"}</button>
            <button className={btn(labels)} onClick={() => { setLabels(!labels); viewer.current?.showLabels(!labels); }}>Names</button>
            <select value="" onChange={(e) => { if (e.target.value) viewer.current?.view(e.target.value); }} aria-label="Go to"
              className="px-3 py-1.5 rounded-full text-sm border border-[#b08a4a] bg-white text-[#163B2A] cursor-pointer">
              <option value="">Go to…</option>
              <optgroup label="Views">
                <option value="overview">Whole layout</option>
                <option value="top">Top view</option>
                <option value="entrance">Entrance</option>
              </optgroup>
              <optgroup label="Parks & places">
                {PLACES.map((p) => <option key={p} value={p}>{p}</option>)}
              </optgroup>
            </select>
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); find(); }}>
              <input value={plot} onChange={(e) => { setPlot(e.target.value); setPlotMsg(""); }} placeholder="Plot no." inputMode="numeric"
                className="w-24 border border-[#b08a4a] rounded-lg px-2 py-1 text-sm bg-white" />
              <button type="submit" className={btn(false)}>Find</button>
            </form>
          </div>
          {plotMsg && <div className="text-xs text-red-700 mt-1">{plotMsg}</div>}
        </div>
        {loading && <div className="absolute inset-0 flex items-center justify-center pointer-events-none"><div className="bg-white/90 rounded-lg px-4 py-2 shadow text-[#163B2A]">Loading 3D layout…</div></div>}
        {error && <div className="absolute inset-0 flex items-center justify-center"><div className="bg-white rounded-lg px-4 py-2 shadow text-red-700">{error}</div></div>}
        <div className="absolute right-3 bottom-3 text-[11px] text-gray-600 bg-white/80 rounded px-2 py-1 max-w-[360px]">
          Artistic impression for illustration only, based on the final layout and landscape concept. Every plot shows the 167 Sq.Yd villa design fitted to the plot; plants and park features are indicative.
        </div>
      </div>
    </div>
  );
}
