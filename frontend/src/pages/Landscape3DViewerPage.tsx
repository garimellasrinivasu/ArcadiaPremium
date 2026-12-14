import { useEffect, useRef, useState } from "react";
import type { SiteModel, SiteViewer } from "../components/site3d/SiteViewer";
import modelUrl from "../assets/site3d/model.json?url";
import groundUrl from "../assets/site3d/ground.webp";
import eastUrl from "../assets/villa3d/167-east/model.json?url";
import westUrl from "../assets/villa3d/167-west/model.json?url";
import type { VillaModel } from "../components/villa3d/VillaViewer";
import type { LandscapeMeta } from "../components/site3d/landscape";
import landMetaUrl from "../assets/site3d/landscape.json?url";
import landBinUrl from "../assets/site3d/landscape.bin?url";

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
  const [drive, setDrive] = useState<{ paused: boolean; view: "chase" | "driver"; ended: boolean } | null>(null);
  const [tip, setTip] = useState<{ title: string; sub?: string; x: number; y: number; pinned?: boolean } | null>(null);

  useEffect(() => {
    let v: SiteViewer | null = null, dead = false;
    (async () => {
      try {
        const json = <T,>(u: string) => fetch(u).then((r) => r.json() as Promise<T>);
        const [{ SiteViewer }, m, east, west, landMeta] = await Promise.all([
          import("../components/site3d/SiteViewer"),
          json<SiteModel>(modelUrl), json<VillaModel>(eastUrl), json<VillaModel>(westUrl), json<LandscapeMeta>(landMetaUrl),
        ]);
        if (dead || !host.current) return;
        v = new SiteViewer(host.current); viewer.current = v;
        v.onDriveEnd = () => setDrive((d) => (d ? { ...d, ended: true } : d));
        v.onFeature = (f, sx, sy, pinned) => {
          const box = host.current?.getBoundingClientRect();
          // pointing shows the name; a click / tap keeps it until the next click (for touch screens)
          if (!f || !box) { setTip((t) => (t?.pinned && !pinned ? t : null)); return; }
          setTip({ title: f.name, sub: f.park, x: sx - box.left, y: sy - box.top, pinned });
        };
        await v.load(m, groundUrl, { east, west }, { meta: landMeta, bin: landBinUrl });
      } catch (e) {
        if (!dead) setError("Could not load the 3D layout.");
        console.error(e);
      } finally { if (!dead) setLoading(false); }
    })();
    return () => { dead = true; v?.dispose(); viewer.current = null; };
  }, []);

  const go = (place: string) => { if (drive) { viewer.current?.stopDrive(); setDrive(null); } viewer.current?.view(place); };
  const startDrive = () => { viewer.current?.startDrive("chase"); setDrive({ paused: false, view: "chase", ended: false }); setTip(null); };
  const stopDrive = () => { viewer.current?.stopDrive(); setDrive(null); };

  const find = () => {
    if (drive) stopDrive();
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
          title="Drag to rotate · scroll / pinch to zoom · right-drag (two fingers) to move · point at or tap any feature to see its name · click a park name to zoom in">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold hidden sm:inline">Landscape 3D Viewer</span>
            <button className={btn(full)} onClick={() => setFull(!full)}>{full ? "Exit full screen" : "Full screen"}</button>
            <button className={btn(labels)} onClick={() => { setLabels(!labels); viewer.current?.showLabels(!labels); }}>Names</button>
            <select value="" onChange={(e) => { if (e.target.value) go(e.target.value); }} aria-label="Go to"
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
            {!drive && <button className={btn(false)} onClick={startDrive} title="Drive from the main road through the entrance arch to the clubhouse">🚗 Drive</button>}
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); find(); }}>
              <input value={plot} onChange={(e) => { setPlot(e.target.value); setPlotMsg(""); }} placeholder="Plot no." inputMode="numeric"
                className="w-24 border border-[#b08a4a] rounded-lg px-2 py-1 text-sm bg-white" />
              <button type="submit" className={btn(false)}>Find</button>
            </form>
          </div>
          {plotMsg && <div className="text-xs text-red-700 mt-1">{plotMsg}</div>}
          {drive && (
            <div className="flex items-center gap-1.5 flex-wrap mt-2 pt-2 border-t border-[#e6dcc8]">
              <span className="text-sm mr-1">🚗 Main road → Entrance arch → Clubhouse</span>
              {drive.ended
                ? <button className={btn(false)} onClick={() => { viewer.current?.restartDrive(); setDrive({ ...drive, ended: false, paused: false }); }}>Drive again</button>
                : <button className={btn(drive.paused)} onClick={() => { viewer.current?.pauseDrive(!drive.paused); setDrive({ ...drive, paused: !drive.paused }); }}>{drive.paused ? "Resume" : "Pause"}</button>}
              <button className={btn(drive.view === "driver")} onClick={() => { const v = drive.view === "driver" ? "chase" : "driver"; viewer.current?.setDriveView(v); setDrive({ ...drive, view: v }); }}>Driver view</button>
              <button className={btn(false)} onClick={stopDrive}>Stop</button>
            </div>
          )}
        </div>
        {tip && (
          <div className="absolute z-10 pointer-events-none bg-[#163B2A]/95 text-white rounded-lg shadow-lg px-3 py-1.5 max-w-[280px]"
            style={{ left: tip.x + 14, top: tip.y + 14, transform: tip.x > (host.current?.clientWidth ?? 0) - 300 ? "translateX(calc(-100% - 28px))" : undefined }}>
            <div className="text-sm font-semibold leading-tight">{tip.title}</div>
            {tip.sub && <div className="text-[11px] opacity-80 leading-tight mt-0.5">{tip.sub}</div>}
          </div>
        )}
        {loading && <div className="absolute inset-0 flex items-center justify-center pointer-events-none"><div className="bg-white/90 rounded-lg px-4 py-2 shadow text-[#163B2A]">Loading 3D layout…</div></div>}
        {error && <div className="absolute inset-0 flex items-center justify-center"><div className="bg-white rounded-lg px-4 py-2 shadow text-red-700">{error}</div></div>}
        <div className="absolute right-3 bottom-3 text-[11px] text-gray-600 bg-white/80 rounded px-2 py-1 max-w-[360px]">
          Artistic impression for illustration only. Parks from the landscape architect's 3D model; every plot shows the 167 Sq.Yd villa design fitted to the plot; trees and shrubs are indicative.
        </div>
      </div>
    </div>
  );
}
