import React, { useState, useCallback, useEffect } from "react";
import { projectService } from "../services/projectService";
import type { ProjectDto } from "../services/projectService";
import { villaConstructionService } from "../services/villaConstructionService";
import type { VillaConstructionStatusDto, VillaInchargeLogDto } from "../services/villaConstructionService";
import {
  ARCADIA_PLOTS,
  CONSTRUCTION_PHASES,
  ARCADIA_CLUSTERS,
  isKalpavruksha,
  isArcadia,
  isAravindham,
  isRedfern,
  hasMasterPlan,
} from "./MasterPlanPage";
import { KALPAVRUKSHA_PLOTS } from "../data/kalpavrukshaPlots";
import type { PlotDef } from "../data/kalpavrukshaPlots";
import { ARAVINDHAM_PLOTS } from "../data/aravindhamPlots";
import { REDFERN_PLOTS } from "../data/redfernPlots";
import { clusterInchargeService, type ClusterInchargeDto } from "../services/clusterInchargeService";
import { authService } from "../services/authService";
import ScheduleImportExport from "../components/ScheduleImportExport";
import PlanVsActualView from "../components/PlanVsActualView";
import { getProjectByName, useHeaderProjectSync } from "../utils/projectLogo";
import { formatDate, formatDateTime, formatWeekdayDate } from "../utils/date";
import { downloadXlsx } from "../utils/sheetjs";
import WorkProgressReportButton from "../components/WorkProgressReport";

type WETab = "construction" | "summary" | "daily" | "plan";

export default function WorkExecutionUpdatesPage() {
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>("");
  const [activeTab, setActiveTab] = useState<WETab>("construction");
  const [activePhase, setActivePhase] = useState(CONSTRUCTION_PHASES[0].key);
  const [isAdmin, setIsAdmin] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const chooseProject = useHeaderProjectSync(projects.map((p) => p.name), selectedProject, (name) => {
    setSelectedProject(name);
    setActiveTab("construction");
    setActivePhase(CONSTRUCTION_PHASES[0].key);
  });
  const projectLogo = getProjectByName(selectedProject)?.logo;
  useEffect(() => { authService.getCurrentUser().then((u) => setIsAdmin(u.role?.name === "ADMIN")).catch(() => {}); }, []);

  const activePlots = isAravindham(selectedProject)
    ? ARAVINDHAM_PLOTS
    : isRedfern(selectedProject)
      ? REDFERN_PLOTS
      : isKalpavruksha(selectedProject)
        ? KALPAVRUKSHA_PLOTS
        : ARCADIA_PLOTS;

  const activeImage = isAravindham(selectedProject)
    ? "/aravindham_masterplan.png"
    : isRedfern(selectedProject)
      ? "/redfern_masterplan.png"
      : isKalpavruksha(selectedProject)
        ? "/kalpavruksha_masterplan.png"
        : "/masterplan_colored.png?v=20261204";

  const projectHasMasterPlan = hasMasterPlan(selectedProject);

  // Load projects
  useEffect(() => {
    projectService.getMyProjects().then((list: ProjectDto[]) => {
      setProjects(list);
      if (list.length > 0 && !selectedProject) {
        const arcadia = list.find((p) => p.name.toLowerCase().includes("arcadia"));
        setSelectedProject(arcadia ? arcadia.name : list[0].name);
      }
    });
  }, []);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Header with project selector */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-3">
          {projectLogo && <img src={projectLogo} alt={selectedProject} className="h-10 sm:h-12 w-auto object-contain shrink-0" />}
          <h1 className="text-lg sm:text-xl font-bold text-gray-800">
            Work Execution Updates &mdash; {selectedProject}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {projectHasMasterPlan && isArcadia(selectedProject) && (
          <ScheduleImportExport projectName={selectedProject} plots={activePlots} isAdmin={isAdmin} onImported={() => setReloadKey((k) => k + 1)} />
        )}
        <select
          value={selectedProject}
          onChange={(e) => chooseProject(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-500"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.name}>{p.name}</option>
          ))}
        </select>
        </div>
      </div>

      {/* Tabs — construction phases + summary (NO Sales tab) */}
      {projectHasMasterPlan && isArcadia(selectedProject) && (
        <div className="flex flex-wrap gap-1.5 bg-gray-100 p-1.5 rounded-lg">
          {CONSTRUCTION_PHASES.map((phase) => (
            <button
              key={phase.key}
              onClick={() => { setActiveTab("construction"); setActivePhase(phase.key); }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition ${activeTab === "construction" && activePhase === phase.key ? "bg-amber-600 text-white shadow" : "text-gray-600 hover:bg-gray-200"}`}
            >
              {phase.label}
            </button>
          ))}
          <button
            onClick={() => setActiveTab("summary")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition ${activeTab === "summary" ? "bg-green-600 text-white shadow" : "text-gray-600 hover:bg-gray-200"}`}
          >
            Summary
          </button>
          <button
            onClick={() => setActiveTab("plan")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition ${activeTab === "plan" ? "bg-purple-600 text-white shadow" : "text-gray-600 hover:bg-gray-200"}`}
          >
            Plan vs Actual
          </button>
          <button
            onClick={() => setActiveTab("daily")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition ${activeTab === "daily" ? "bg-blue-600 text-white shadow" : "text-gray-600 hover:bg-gray-200"}`}
          >
            Daily Report
          </button>
        </div>
      )}

      {/* No master plan message */}
      {!projectHasMasterPlan && (
        <div className="text-center py-16">
          <p className="text-sm text-gray-400">No master plan has been configured for <strong>{selectedProject}</strong>.</p>
        </div>
      )}

      {/* Construction Map */}
      {projectHasMasterPlan && isArcadia(selectedProject) && activeTab === "construction" && (
        <ConstructionMapView
          key={`${activePhase}-${reloadKey}`}
          projectName={selectedProject}
          phase={activePhase}
          plots={activePlots}
          image={activeImage}
        />
      )}

      {/* Daily Report */}
      {projectHasMasterPlan && isArcadia(selectedProject) && activeTab === "daily" && (
        <DailyReportView projectName={selectedProject} plots={activePlots} />
      )}

      {/* Plan vs Actual (day / week / month) */}
      {projectHasMasterPlan && isArcadia(selectedProject) && activeTab === "plan" && (
        <PlanVsActualView key={reloadKey} projectName={selectedProject} isAdmin={isAdmin} />
      )}

      {/* Summary */}
      {projectHasMasterPlan && isArcadia(selectedProject) && activeTab === "summary" && (
        <ConstructionSummaryView
          key={reloadKey}
          projectName={selectedProject}
          plots={activePlots}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  CONSTRUCTION MAP VIEW                                              */
/* ------------------------------------------------------------------ */

function ConstructionMapView({
  projectName,
  phase,
  plots,
  image,
}: {
  projectName: string;
  phase: string;
  plots: PlotDef[];
  image: string;
}) {
  const [statuses, setStatuses] = useState<Map<number, VillaConstructionStatusDto>>(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clusterIncharges, setClusterIncharges] = useState<ClusterInchargeDto[]>([]);

  // Modal state
  const [modalVilla, setModalVilla] = useState<PlotDef | null>(null);
  const [modalActivity, setModalActivity] = useState<number>(1);
  const [modalDone, setModalDone] = useState(false);
  const [modalIncharge, setModalIncharge] = useState("");
  const [modalPlannedDate, setModalPlannedDate] = useState("");
  const [modalRevisedDate, setModalRevisedDate] = useState("");
  const [modalActualDate, setModalActualDate] = useState("");
  const [inchargeLogs, setInchargeLogs] = useState<VillaInchargeLogDto[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [saved, setSaved] = useState(false);

  const phaseInfo = CONSTRUCTION_PHASES.find((p) => p.key === phase)!;

  // Load cluster incharges once
  useEffect(() => {
    clusterInchargeService.getActive().then(setClusterIncharges).catch(() => {});
  }, []);

  // Load statuses for this phase
  useEffect(() => {
    setLoading(true);
    villaConstructionService
      .getByPhase(projectName, phase)
      .then((list) => {
        const map = new Map<number, VillaConstructionStatusDto>();
        list.forEach((s) => map.set(s.villaNumber, s));
        setStatuses(map);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [projectName, phase]);

  /** Find cluster incharge name for a villa number */
  const getClusterIncharge = useCallback((villaNum: number): string => {
    for (const ci of clusterIncharges) {
      if (!ci.villaNumbers) continue;
      const villas = ci.villaNumbers.split(",").map((v) => parseInt(v.trim(), 10));
      if (villas.includes(villaNum)) return ci.inchargeName;
    }
    return "";
  }, [clusterIncharges]);

  const openModal = useCallback((plot: PlotDef, actIdx: number) => {
    const status = statuses.get(plot.villa);
    setModalVilla(plot);
    setModalActivity(actIdx);
    setModalDone(actIdx === 1 ? (status?.activity1Done ?? false) : (status?.activity2Done ?? false));
    // Auto-populate incharge from cluster data if no existing incharge saved
    const existingIncharge = status?.incharge ?? "";
    setModalIncharge(existingIncharge || getClusterIncharge(plot.villa));
    setModalPlannedDate(status?.plannedTargetDate ?? "");
    setModalRevisedDate(status?.revisedPlannedDate ?? "");
    setModalActualDate(status?.actualCompletionDate ?? "");
    // Reset saved state and fetch incharge change logs for this villa
    setSaved(false);
    setInchargeLogs([]);
    setLogsLoading(true);
    villaConstructionService.getInchargeLogs(projectName, plot.villa)
      .then(setInchargeLogs)
      .catch(() => {})
      .finally(() => setLogsLoading(false));
  }, [statuses, getClusterIncharge, projectName]);

  const closeModal = useCallback(() => setModalVilla(null), []);

  const handleSave = useCallback(async () => {
    if (!modalVilla) return;
    setSaving(true);
    try {
      const updated = await villaConstructionService.updateDetails(
        projectName, modalVilla.villa, phase, modalActivity,
        modalDone, modalIncharge, modalPlannedDate, modalRevisedDate, modalActualDate
      );
      setStatuses((prev) => {
        const next = new Map(prev);
        next.set(modalVilla.villa, updated);
        return next;
      });
      setSaved(true);
      // Refresh incharge logs after save to show latest change
      villaConstructionService.getInchargeLogs(projectName, modalVilla.villa)
        .then(setInchargeLogs)
        .catch(() => {});
    } catch (err: any) {
      console.error("Save failed:", err);
      alert("Failed to save. Please try again.");
    } finally {
      setSaving(false);
    }
  }, [projectName, phase, modalVilla, modalActivity, modalDone, modalIncharge, modalPlannedDate, modalRevisedDate, modalActualDate]);

  // Count completed activities
  const a1Done = Array.from(statuses.values()).filter((s) => s.activity1Done).length;
  const a2Done = Array.from(statuses.values()).filter((s) => s.activity2Done).length;

  return (
    <>
      {/* Legend */}
      <div className="flex flex-wrap gap-3 text-xs items-center">
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-3 rounded bg-gray-400" />
          Not Done
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 h-3 rounded bg-green-500" />
          Done
        </span>
        <span className="flex items-center gap-1.5" title="No date in the schedule — planned date set to the import day">
          <span className="w-4 h-3 rounded bg-amber-300 border border-amber-500" />
          Planned date not updated
        </span>
        {!phaseInfo.single && (
          <span className="flex items-center gap-1.5">
            <span className="w-1 h-3 rounded bg-red-600" />
            Split Line
          </span>
        )}
        <span className="text-gray-400">|</span>
        {phaseInfo.single ? (
          <span className="text-gray-600 font-medium">
            {phaseInfo.activity1}: <span className="text-green-700">{a1Done}</span>/{plots.length}
          </span>
        ) : (
          <>
            <span className="text-gray-600 font-medium">
              {phaseInfo.activity1}: <span className="text-green-700">{a1Done}</span>/{plots.length}
            </span>
            <span className="text-gray-600 font-medium">
              {phaseInfo.activity2}: <span className="text-green-700">{a2Done}</span>/{plots.length}
            </span>
          </>
        )}
        {!phaseInfo.single && (
          <span className="hidden sm:inline text-gray-400 ml-2">Click left half = {phaseInfo.activity1} &bull; Right half = {phaseInfo.activity2}</span>
        )}
        <button
          className="ml-auto px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
          onClick={() => {
            const container = document.getElementById("we-construction-map-container");
            if (!container) return;
            const w = window as any;
            const doCapture = () => {
              w.html2canvas(container, { useCORS: true, scale: 1 }).then((canvas: HTMLCanvasElement) => {
                const link = document.createElement("a");
                link.download = `work-execution-${phase}.png`;
                link.href = canvas.toDataURL("image/png");
                link.click();
              });
            };
            if (w.html2canvas) { doCapture(); return; }
            const script = document.createElement("script");
            script.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
            script.onload = doCapture;
            script.onerror = () => alert("Could not load screenshot library. Use browser screenshot instead.");
            document.head.appendChild(script);
          }}
        >
          Download Screenshot
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-64">
          <div className="text-gray-500">Loading construction status...</div>
        </div>
      ) : (
        <div
          className="relative overflow-auto border border-gray-200 sm:border-2 rounded-lg sm:rounded-xl bg-white"
          style={{ height: "calc(100vh - 240px)" }}
        >
          <div id="we-construction-map-container" style={{ position: "relative", width: "100%" }}>
            <img
              src={image}
              alt="Master Plan - Construction"
              className="w-full h-auto select-none"
              draggable={false}
            />

            {/* Villa overlays for construction toggling */}
            {plots.map((plot) => {
              const status = statuses.get(plot.villa);
              const a1 = status?.activity1Done ?? false;
              const a2 = status?.activity2Done ?? false;
              const isSingle = !!phaseInfo.single;
              const notUpdated = !a1 && !!status?.plannedDateDefaulted;
              const planned = !a1 && status?.plannedTargetDate ? status.plannedTargetDate : "";

              return (
                <div
                  key={plot.villa}
                  style={{
                    position: "absolute",
                    left: `${plot.left}%`,
                    top: `${plot.top}%`,
                    width: `${plot.width}%`,
                    height: `${plot.height}%`,
                    display: "flex",
                    zIndex: 1,
                    borderRadius: "2px",
                    overflow: "hidden",
                  }}
                >
                  {isSingle ? (
                    <div
                      onClick={() => openModal(plot, 1)}
                      title={`Villa ${plot.villa} - ${phaseInfo.activity1}: ${a1 ? "Done" : "Not Done"}${!a1 && status?.plannedTargetDate ? ` · Planned ${formatDate(status.plannedTargetDate)}${notUpdated ? " (not updated)" : ""}` : ""} (Click to edit)`}
                      style={{
                        width: "100%",
                        height: "100%",
                        background: a1
                          ? "rgba(34, 197, 94, 1)"
                          : notUpdated ? "rgba(252, 211, 77, 1)" : "rgba(220, 220, 220, 1)",
                        border: `1px solid ${a1 ? "#16a34a" : notUpdated ? "#d97706" : "#999"}`,
                        cursor: "pointer",
                        transition: "background 0.2s",
                        borderRadius: "2px",
                      }}
                    />
                  ) : (
                    <>
                      <div
                        onClick={() => openModal(plot, 1)}
                        title={`Villa ${plot.villa} - ${phaseInfo.activity1}: ${a1 ? "Done" : "Not Done"} (Click to edit)`}
                        style={{
                          width: "50%",
                          height: "100%",
                          background: a1
                            ? "rgba(34, 197, 94, 1)"
                            : "rgba(220, 220, 220, 1)",
                          border: `1px solid ${a1 ? "#16a34a" : "#999"}`,
                          borderRight: "none",
                          cursor: "pointer",
                          transition: "background 0.2s",
                          borderRadius: "2px 0 0 2px",
                        }}
                      />
                      <div
                        style={{
                          width: "2px",
                          height: "100%",
                          background: "#dc2626",
                          flexShrink: 0,
                        }}
                      />
                      <div
                        onClick={() => openModal(plot, 2)}
                        title={`Villa ${plot.villa} - ${phaseInfo.activity2}: ${a2 ? "Done" : "Not Done"} (Click to edit)`}
                        style={{
                          width: "50%",
                          height: "100%",
                          background: a2
                            ? "rgba(34, 197, 94, 1)"
                            : "rgba(220, 220, 220, 1)",
                          border: `1px solid ${a2 ? "#16a34a" : "#999"}`,
                          borderLeft: "none",
                          cursor: "pointer",
                          transition: "background 0.2s",
                          borderRadius: "0 2px 2px 0",
                        }}
                      />
                    </>
                  )}
                  {/* Villa number + details label */}
                  <div
                    style={{
                      position: "absolute",
                      top: "50%",
                      left: "50%",
                      transform: "translate(-50%, -50%)",
                      pointerEvents: "none",
                      userSelect: "none",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      lineHeight: 1.15,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <span style={{ fontSize: "clamp(5px, 0.7vw, 11px)", fontWeight: 800, color: "#000", textShadow: "0 0 2px rgba(255,255,255,0.8)" }}>
                      {plot.villa}
                    </span>
                    <span style={{ fontSize: "clamp(3px, 0.45vw, 7px)", fontWeight: 700, color: "#000", textShadow: "0 0 2px rgba(255,255,255,0.7)" }}>
                      {plot.sqYards} SqYd
                    </span>
                    <span style={{ fontSize: "clamp(3px, 0.4vw, 6px)", fontWeight: 700, color: "#333", textShadow: "0 0 2px rgba(255,255,255,0.7)" }}>
                      {plot.facing}
                    </span>
                    {planned && (
                      <span style={{ fontSize: "clamp(3px, 0.4vw, 6px)", fontWeight: 800, color: !notUpdated && planned < new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) ? "#b91c1c" : "#1f2937", textShadow: "0 0 2px rgba(255,255,255,0.7)" }}>
                        {planned.slice(8, 10)}/{planned.slice(5, 7)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Villa Details Popup Modal */}
      {modalVilla && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={closeModal}>
          <div
            className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-gradient-to-r from-amber-600 to-amber-700 px-6 py-4 text-white">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold">Villa {modalVilla.villa}</h3>
                  <p className="text-sm text-amber-100">
                    {phaseInfo.label} — {modalActivity === 1 ? phaseInfo.activity1 : phaseInfo.activity2}
                  </p>
                </div>
                <button onClick={closeModal} className="text-white/80 hover:text-white text-2xl leading-none">&times;</button>
              </div>
              <div className="flex gap-4 mt-2 text-xs text-amber-100">
                <span>{modalVilla.sqYards} SqYd</span>
                <span>{modalVilla.facing}</span>
              </div>
            </div>

            {/* Form */}
            <div className="px-6 py-5 space-y-4">
              {/* Status toggle */}
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-gray-700">Status</label>
                <button
                  onClick={() => {
                    const newDone = !modalDone;
                    setModalDone(newDone);
                    if (newDone && !modalActualDate) {
                      setModalActualDate(new Date().toISOString().slice(0, 10));
                    }
                  }}
                  className={`px-4 py-1.5 rounded-full text-sm font-semibold transition ${
                    modalDone
                      ? "bg-green-100 text-green-700 border border-green-300"
                      : "bg-gray-100 text-gray-600 border border-gray-300"
                  }`}
                >
                  {modalDone ? "Completed" : "Not Done"}
                </button>
              </div>

              {/* Incharge */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Incharge</label>
                <select
                  value={modalIncharge}
                  onChange={(e) => setModalIncharge(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none bg-white"
                >
                  <option value="">-- Select Incharge --</option>
                  {clusterIncharges
                    .filter((ci) => ci.active)
                    .map((ci) => (
                      <option key={ci.id} value={ci.inchargeName}>
                        {ci.inchargeName} (Cluster {ci.clusterNumber})
                      </option>
                    ))}
                  {/* Show current value if it doesn't match any active incharge */}
                  {modalIncharge &&
                    !clusterIncharges.some((ci) => ci.active && ci.inchargeName === modalIncharge) && (
                      <option value={modalIncharge}>{modalIncharge}</option>
                    )}
                </select>
              </div>

              {/* Incharge Change Log */}
              {inchargeLogs.length > 0 && (
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Incharge Change History
                  </label>
                  <div className="max-h-28 overflow-y-auto border border-gray-200 rounded-lg">
                    <table className="min-w-full text-xs">
                      <thead className="bg-gray-50 sticky top-0">
                        <tr>
                          <th className="px-2 py-1 text-left text-gray-500 font-medium">From</th>
                          <th className="px-2 py-1 text-left text-gray-500 font-medium">To</th>
                          <th className="px-2 py-1 text-left text-gray-500 font-medium">By</th>
                          <th className="px-2 py-1 text-left text-gray-500 font-medium">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {inchargeLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="px-2 py-1 text-red-600">{log.oldIncharge || <span className="text-gray-400 italic">(Not Set)</span>}</td>
                            <td className="px-2 py-1 text-green-600 font-medium">{log.newIncharge || "—"}</td>
                            <td className="px-2 py-1 text-gray-600">{log.changedBy}</td>
                            <td className="px-2 py-1 text-gray-500">
                              {formatDateTime(log.changedAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {logsLoading && (
                <p className="text-xs text-gray-400">Loading change history...</p>
              )}

              {/* Row 1: Planned Target Date | Revised Planned Target Date */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Planned Target Date</label>
                  <input
                    type="date"
                    value={modalPlannedDate}
                    onChange={(e) => setModalPlannedDate(e.target.value)}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none ${
                      modalVilla && statuses.get(modalVilla.villa)?.plannedDateDefaulted && modalPlannedDate === statuses.get(modalVilla.villa)?.plannedTargetDate
                        ? "border-amber-500 bg-amber-50" : "border-gray-300"}`}
                  />
                  {modalVilla && statuses.get(modalVilla.villa)?.plannedDateDefaulted && modalPlannedDate === statuses.get(modalVilla.villa)?.plannedTargetDate && (
                    <p className="text-[11px] text-amber-700 mt-1">Not updated — no date in the schedule, set to the import day. Enter the real date and Save.</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Revised Planned Target Date</label>
                  <input
                    type="date"
                    value={modalRevisedDate}
                    onChange={(e) => setModalRevisedDate(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none"
                  />
                </div>
              </div>

              {/* Row 2: Actual Date of Completion | Delay in Days */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Actual Date of Completion</label>
                  <input
                    type="date"
                    value={modalActualDate}
                    onChange={(e) => setModalActualDate(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Delay in Days</label>
                  {(() => {
                    // Calculate delay: Actual Completion Date - Planned Target Date
                    let delay: number | null = null;
                    if (modalPlannedDate && modalActualDate && modalPlannedDate.length >= 10 && modalActualDate.length >= 10) {
                      const planned = new Date(modalPlannedDate + "T00:00:00");
                      const actual = new Date(modalActualDate + "T00:00:00");
                      if (!isNaN(planned.getTime()) && !isNaN(actual.getTime())) {
                        delay = Math.round((actual.getTime() - planned.getTime()) / 86400000);
                      }
                    }
                    // Fallback to backend-calculated value if available
                    if (delay === null && modalVilla) {
                      const status = statuses.get(modalVilla.villa);
                      if (status?.delayInDays != null) delay = Number(status.delayInDays);
                    }
                    if (delay !== null) {
                      const color = delay > 0 ? "bg-red-50 text-red-600 border border-red-200" : delay < 0 ? "bg-green-50 text-green-600 border border-green-200" : "bg-gray-50 text-gray-600 border border-gray-200";
                      const label = delay > 0 ? `+${delay} days` : delay < 0 ? `${delay} days (ahead)` : "On schedule";
                      return <div className={`px-3 py-2 rounded-lg text-sm font-bold text-center ${color}`}>{label}</div>;
                    }
                    return <div className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-400 text-center">—</div>;
                  })()}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-gray-50 border-t flex justify-end gap-3">
              <button
                onClick={closeModal}
                className="px-4 py-2 text-sm text-gray-600 border border-gray-300 rounded-lg hover:bg-gray-100"
              >
                {saved ? "Close" : "Cancel"}
              </button>
              {saved ? (
                <span className="px-5 py-2 text-sm text-white bg-green-600 rounded-lg font-medium inline-flex items-center gap-1">
                  Saved &#10003;
                </span>
              ) : (
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="px-5 py-2 text-sm text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-50 font-medium"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  CONSTRUCTION SUMMARY VIEW                                          */
/* ------------------------------------------------------------------ */

function ConstructionSummaryView({
  projectName,
  plots,
}: {
  projectName: string;
  plots: PlotDef[];
}) {
  const [allStatuses, setAllStatuses] = useState<VillaConstructionStatusDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<"villa" | "cluster">("villa");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setLoading(true);
    villaConstructionService
      .getAllByProject(projectName)
      .then(setAllStatuses)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [projectName]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Loading construction summary...</div>
      </div>
    );
  }

  // Build lookup: villaNumber -> phase -> status
  const statusMap = new Map<string, VillaConstructionStatusDto>();
  allStatuses.forEach((s) => {
    statusMap.set(`${s.villaNumber}-${s.phase}`, s);
  });

  const totalActs = CONSTRUCTION_PHASES.reduce((sum, p) => sum + (p.single ? 1 : 2), 0);

  // Helper: compute done count for a villa
  function villaDoneCount(villaNum: number): number {
    let count = 0;
    CONSTRUCTION_PHASES.forEach((phase) => {
      const s = statusMap.get(`${villaNum}-${phase.key}`);
      if (s?.activity1Done) count++;
      if (!phase.single && s?.activity2Done) count++;
    });
    return count;
  }

  // Calculate phase totals (overall)
  const phaseTotals = CONSTRUCTION_PHASES.map((phase) => {
    let a1Count = 0;
    let a2Count = 0;
    plots.forEach((p) => {
      const s = statusMap.get(`${p.villa}-${phase.key}`);
      if (s?.activity1Done) a1Count++;
      if (s?.activity2Done) a2Count++;
    });
    return { ...phase, a1Count, a2Count };
  });

  // Overall completion
  const totalActivities = plots.length * totalActs;
  const completedActivities = phaseTotals.reduce((sum, p) => sum + p.a1Count + (p.single ? 0 : p.a2Count), 0);
  const overallPercent = totalActivities > 0 ? Math.round((completedActivities / totalActivities) * 100) : 0;

  // Cluster-wise summary
  const clusterColors = ["#2563eb", "#16a34a", "#d97706", "#9333ea"];
  const clusterSummary = ARCADIA_CLUSTERS.map((cluster) => {
    const clusterPlots = plots.filter((p) => cluster.villas.includes(p.villa));
    const clusterTotal = clusterPlots.length * totalActs;
    let clusterDone = 0;
    clusterPlots.forEach((p) => { clusterDone += villaDoneCount(p.villa); });
    const pct = clusterTotal > 0 ? Math.round((clusterDone / clusterTotal) * 100) : 0;

    // Phase breakdown per cluster
    const phaseBreakdown = CONSTRUCTION_PHASES.map((phase) => {
      let a1 = 0, a2 = 0;
      clusterPlots.forEach((p) => {
        const s = statusMap.get(`${p.villa}-${phase.key}`);
        if (s?.activity1Done) a1++;
        if (s?.activity2Done) a2++;
      });
      return { ...phase, a1, a2, total: clusterPlots.length };
    });

    return { ...cluster, villaCount: clusterPlots.length, clusterDone, clusterTotal, pct, phaseBreakdown };
  });

  const sortedPlots = plots.slice().sort((a, b) => {
    if (sortBy === "cluster") {
      const clusterA = ARCADIA_CLUSTERS.findIndex((c) => c.villas.includes(a.villa));
      const clusterB = ARCADIA_CLUSTERS.findIndex((c) => c.villas.includes(b.villa));
      if (clusterA !== clusterB) return clusterA - clusterB;
    }
    return a.villa - b.villa;
  });

  /** The villa-wise status table as an Excel sheet, in the order shown on screen */
  const exportExcel = async () => {
    setExporting(true);
    try {
      const rows = sortedPlots.map((plot) => {
        const clusterIdx = ARCADIA_CLUSTERS.findIndex((c) => c.villas.includes(plot.villa));
        const row: Record<string, unknown> = { Villa: plot.villa, Cluster: clusterIdx >= 0 ? `C${clusterIdx + 1}` : "" };
        CONSTRUCTION_PHASES.forEach((phase) => {
          const st = statusMap.get(`${plot.villa}-${phase.key}`);
          row[phase.single ? phase.label : `${phase.label} – ${phase.activity1}`] = st?.activity1Done ? "Done" : "";
          if (!phase.single) row[`${phase.label} – ${phase.activity2}`] = st?.activity2Done ? "Done" : "";
        });
        const done = villaDoneCount(plot.villa);
        row["Done"] = `${done}/${totalActs}`;
        row["% Complete"] = Math.round((done / totalActs) * 100);
        return row;
      });
      const day = formatDate(new Date()).replace(/\//g, "-");
      await downloadXlsx(`Villa-wise Status ${projectName} ${day}.xlsx`, "Villa-wise Status", rows);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not create the Excel file");
    }
    setExporting(false);
  };

  return (
    <div className="space-y-4">
      {/* Overall progress */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-gray-700">Overall Construction Progress</h3>
          <span className="flex items-center gap-3">
            <WorkProgressReportButton projectName={projectName} statuses={allStatuses} villas={plots.map((p) => p.villa)} />
            <span className="text-lg font-bold text-arcadia-700">{overallPercent}%</span>
          </span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-3">
          <div
            className="h-3 rounded-full transition-all duration-500"
            style={{
              width: `${overallPercent}%`,
              background: overallPercent === 100 ? "#16a34a" : overallPercent > 50 ? "#f59e0b" : "#3b82f6",
            }}
          />
        </div>
        <p className="text-xs text-gray-500 mt-1">
          {completedActivities} of {totalActivities} activities completed across {plots.length} villas
        </p>
      </div>

      {/* Cluster-wise Summary */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 font-semibold text-gray-700">Cluster-wise Summary</div>
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-0 divide-y lg:divide-y-0 lg:divide-x divide-gray-200">
          {clusterSummary.map((cluster, idx) => (
            <div key={cluster.name} className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold" style={{ color: clusterColors[idx] }}>{cluster.name}</h4>
                <span className="text-lg font-bold" style={{ color: clusterColors[idx] }}>{cluster.pct}%</span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-2.5">
                <div className="h-2.5 rounded-full transition-all" style={{ width: `${cluster.pct}%`, background: clusterColors[idx] }} />
              </div>
              <p className="text-[11px] text-gray-500">
                {cluster.clusterDone}/{cluster.clusterTotal} activities &middot; {cluster.villaCount} villas
              </p>
              {/* Phase breakdown for this cluster */}
              <div className="space-y-1">
                {cluster.phaseBreakdown.map((pb) => {
                  const pbDone = pb.a1 + (pb.single ? 0 : pb.a2);
                  const pbTotal = pb.total * (pb.single ? 1 : 2);
                  const pbPct = pbTotal > 0 ? Math.round((pbDone / pbTotal) * 100) : 0;
                  return (
                    <div key={pb.key} className="flex items-center gap-2 text-[10px]">
                      <span className="text-gray-600 w-32 truncate">{pb.label}</span>
                      <div className="flex-1 bg-gray-100 rounded-full h-1.5">
                        <div className="h-1.5 rounded-full" style={{ width: `${pbPct}%`, background: clusterColors[idx] }} />
                      </div>
                      <span className="text-gray-500 w-10 text-right">{pbPct}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Phase summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {phaseTotals.map((phase) => {
          const phaseTotal = plots.length * (phase.single ? 1 : 2);
          const phaseDone = phase.a1Count + (phase.single ? 0 : phase.a2Count);
          const pct = Math.round((phaseDone / phaseTotal) * 100);
          return (
            <div key={phase.key} className="bg-white rounded-xl border border-gray-200 p-4">
              <h4 className="text-xs font-semibold text-gray-600 mb-2">{phase.label}</h4>
              <div className="flex justify-between text-xs text-gray-500 mb-1">
                <span>{phase.activity1}: {phase.a1Count}/{plots.length}</span>
                {!phase.single && <span>{phase.activity2}: {phase.a2Count}/{plots.length}</span>}
              </div>
              <div className="w-full bg-gray-200 rounded-full h-2">
                <div
                  className="h-2 rounded-full transition-all"
                  style={{
                    width: `${pct}%`,
                    background: pct === 100 ? "#16a34a" : pct > 50 ? "#f59e0b" : "#3b82f6",
                  }}
                />
              </div>
              <div className="text-right text-xs font-bold text-gray-600 mt-1">{pct}%</div>
            </div>
          );
        })}
      </div>

      {/* Villa-wise Status Table (1-244) */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 flex items-center justify-between">
          <span className="font-semibold text-gray-700">Villa-wise Status (1 &ndash; {plots.length})</span>
          <div className="flex items-center gap-2">
          <button onClick={() => void exportExcel()} disabled={exporting || !plots.length}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-green-600 text-white hover:bg-green-700 disabled:opacity-50">
            {exporting ? "Preparing…" : "⬇ Download Excel"}
          </button>
          <div className="flex items-center gap-1.5 bg-gray-100 rounded-lg p-0.5">
            <button
              onClick={() => setSortBy("villa")}
              className={`px-3 py-1 rounded text-xs font-medium transition ${sortBy === "villa" ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
            >
              Sort by Villa
            </button>
            <button
              onClick={() => setSortBy("cluster")}
              className={`px-3 py-1 rounded text-xs font-medium transition ${sortBy === "cluster" ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}
            >
              Sort by Cluster
            </button>
          </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="px-3 py-2 text-left font-semibold text-gray-700 sticky left-0 bg-gray-50">Villa</th>
                <th className="px-2 py-2 text-center font-semibold text-gray-700">Cluster</th>
                {CONSTRUCTION_PHASES.map((phase) => (
                  <th key={phase.key} className="px-2 py-2 text-center font-semibold text-gray-700" colSpan={phase.single ? 1 : 2}>
                    {phase.label}
                  </th>
                ))}
                <th className="px-3 py-2 text-center font-semibold text-gray-700">Status</th>
              </tr>
              <tr className="bg-gray-50 border-b">
                <th className="sticky left-0 bg-gray-50" />
                <th />
                {CONSTRUCTION_PHASES.map((phase) => (
                  <React.Fragment key={phase.key}>
                    <th className="px-1 py-1 text-center text-[10px] text-gray-500 font-normal">{phase.activity1}</th>
                    {!phase.single && <th className="px-1 py-1 text-center text-[10px] text-gray-500 font-normal">{phase.activity2}</th>}
                  </React.Fragment>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {sortedPlots.map((plot) => {
                  const doneCount = villaDoneCount(plot.villa);
                  const isComplete = doneCount === totalActs;
                  const clusterIdx = ARCADIA_CLUSTERS.findIndex((c) => c.villas.includes(plot.villa));
                  const clusterLabel = clusterIdx >= 0 ? `C${clusterIdx + 1}` : "";
                  return (
                    <tr key={plot.villa} className={`border-b hover:bg-gray-50 ${isComplete ? "bg-green-50" : ""}`}>
                      <td className="px-3 py-1.5 font-medium text-gray-800 sticky left-0 bg-white">{plot.villa}</td>
                      <td className="px-2 py-1.5 text-center">
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                          clusterIdx === 0 ? "bg-blue-100 text-blue-700" : clusterIdx === 1 ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                        }`}>{clusterLabel}</span>
                      </td>
                      {CONSTRUCTION_PHASES.map((phase) => {
                        const s = statusMap.get(`${plot.villa}-${phase.key}`);
                        return (
                          <React.Fragment key={phase.key}>
                            <td className="px-1 py-1.5 text-center">
                              <span className={`inline-block w-4 h-4 rounded-sm ${s?.activity1Done ? "bg-green-500" : "bg-gray-200"}`} />
                            </td>
                            {!phase.single && (
                              <td className="px-1 py-1.5 text-center">
                                <span className={`inline-block w-4 h-4 rounded-sm ${s?.activity2Done ? "bg-green-500" : "bg-gray-200"}`} />
                              </td>
                            )}
                          </React.Fragment>
                        );
                      })}
                      <td className="px-3 py-1.5 text-center">
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${isComplete ? "bg-green-100 text-green-700" : doneCount > 0 ? "bg-amber-100 text-amber-700" : "bg-gray-100 text-gray-500"}`}>
                          {doneCount}/{totalActs}
                        </span>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  DAILY REPORT VIEW — what was completed on a given day              */
/* ------------------------------------------------------------------ */

const IST_TZ = "Asia/Kolkata";
const istDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: IST_TZ }); // YYYY-MM-DD
function shiftDate(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function formatDay(ymd: string): string {
  return formatWeekdayDate(ymd);
}

/**
 * Date (IST) on which a done stage was completed. Entries saved before completion times were
 * recorded fall back to the actual completion date, then to the last-updated time (stored in UTC).
 */
function completionDay(s: VillaConstructionStatusDto): { day: string; exact: boolean } | null {
  if (!s.activity1Done) return null;
  if (s.completedAt) return { day: s.completedAt.slice(0, 10), exact: true };
  if (s.actualCompletionDate) return { day: s.actualCompletionDate.slice(0, 10), exact: false };
  if (s.completionImported) return null; // marked done by a schedule import, not completed on any particular day
  if (s.updatedAt) return { day: istDate(new Date(`${s.updatedAt}Z`)), exact: false };
  return null;
}

function DailyReportView({ projectName, plots }: { projectName: string; plots: PlotDef[] }) {
  const today = istDate(new Date());
  const [reportDay, setReportDay] = useState(shiftDate(today, -1));
  const [allStatuses, setAllStatuses] = useState<VillaConstructionStatusDto[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    villaConstructionService
      .getAllByProject(projectName)
      .then(setAllStatuses)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [projectName]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Loading daily report...</div>
      </div>
    );
  }

  const prevDay = shiftDate(reportDay, -1);
  const plotVillas = new Set(plots.map((p) => p.villa));
  const phaseLabel = new Map(CONSTRUCTION_PHASES.map((p) => [p.key, p.label]));
  const phaseOrder = new Map(CONSTRUCTION_PHASES.map((p, i) => [p.key, i]));
  const clusterOf = (villa: number) => ARCADIA_CLUSTERS.find((c) => c.villas.includes(villa))?.name ?? "Unassigned";

  // Every done stage with the day it was completed
  const done = allStatuses
    .filter((s) => plotVillas.has(s.villaNumber) && phaseOrder.has(s.phase))
    .map((s) => ({ s, c: completionDay(s) }))
    .filter((x): x is { s: VillaConstructionStatusDto; c: { day: string; exact: boolean } } => x.c !== null);

  const onDay = done.filter((x) => x.c.day === reportDay);
  const approxCount = onDay.filter((x) => !x.c.exact).length;

  // Stage totals at end of previous day vs end of report day
  const stageRows = CONSTRUCTION_PHASES.map((phase) => {
    const forPhase = done.filter((x) => x.s.phase === phase.key);
    const before = forPhase.filter((x) => x.c.day <= prevDay).length;
    const after = forPhase.filter((x) => x.c.day <= reportDay).length;
    return { key: phase.key, label: phase.label, before, after, change: after - before };
  });

  // Cluster -> stage -> villas completed on the report day
  const clusterColors = ["#2563eb", "#16a34a", "#d97706", "#9333ea"];
  const clusterRows = ARCADIA_CLUSTERS.map((cluster, ci) => {
    const items = onDay.filter((x) => cluster.villas.includes(x.s.villaNumber));
    const byStage = CONSTRUCTION_PHASES.map((phase) => ({
      label: phase.label,
      villas: items.filter((x) => x.s.phase === phase.key).map((x) => x.s.villaNumber).sort((a, b) => a - b),
    })).filter((r) => r.villas.length > 0);
    return { name: cluster.name, color: clusterColors[ci % clusterColors.length], total: items.length, villaCount: new Set(items.map((x) => x.s.villaNumber)).size, byStage };
  });

  // Villa -> stages completed on the report day
  const villaRows = Array.from(
    onDay.reduce((m, x) => m.set(x.s.villaNumber, [...(m.get(x.s.villaNumber) || []), x.s]), new Map<number, VillaConstructionStatusDto[]>())
  )
    .sort(([a], [b]) => a - b)
    .map(([villa, list]) => ({
      villa,
      cluster: clusterOf(villa),
      stages: list.sort((a, b) => (phaseOrder.get(a.phase) ?? 0) - (phaseOrder.get(b.phase) ?? 0)).map((s) => phaseLabel.get(s.phase) ?? s.phase),
      by: Array.from(new Set(list.map((s) => s.updatedBy).filter(Boolean))).join(", "),
    }));

  const downloadCsv = () => {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [["Date", "Villa", "Cluster", "Stages completed", "Updated by"].map(esc).join(",")];
    villaRows.forEach((r) => lines.push([reportDay, r.villa, r.cluster, r.stages.join("; "), r.by].map(esc).join(",")));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `daily-report-${reportDay}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const dayBtn = (label: string, day: string) => (
    <button
      onClick={() => setReportDay(day)}
      className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${reportDay === day ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      {/* Date controls */}
      <div className="bg-white rounded-xl border border-gray-200 p-3 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-gray-700 mr-1">Report date</span>
        <button onClick={() => setReportDay(shiftDate(reportDay, -1))} className="px-2 py-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-sm" aria-label="Previous day">&lsaquo;</button>
        <input
          type="date"
          value={reportDay}
          max={today}
          onChange={(e) => e.target.value && setReportDay(e.target.value)}
          className="border border-gray-300 rounded-md px-2 py-1 text-sm"
        />
        <button onClick={() => setReportDay(shiftDate(reportDay, 1))} disabled={reportDay >= today} className="px-2 py-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-sm disabled:opacity-40" aria-label="Next day">&rsaquo;</button>
        {dayBtn("Yesterday", shiftDate(today, -1))}
        {dayBtn("Today", today)}
        <div className="flex-1" />
        <button onClick={downloadCsv} disabled={villaRows.length === 0} className="px-3 py-1.5 rounded-md bg-green-600 text-white text-xs font-medium hover:bg-green-700 disabled:opacity-40">
          Download (Excel CSV)
        </button>
      </div>

      {/* Headline */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <h3 className="text-sm font-semibold text-gray-700">
          Work completed on {formatDay(reportDay)}{reportDay === today ? " (so far today)" : ""}
        </h3>
        <p className="text-2xl font-bold text-gray-900 mt-1">
          {onDay.length} stage{onDay.length === 1 ? "" : "s"} completed across {villaRows.length} villa{villaRows.length === 1 ? "" : "s"}
        </p>
        <p className="text-xs text-gray-500 mt-1">Compared with the position at the end of {formatDay(prevDay)}.</p>
      </div>

      {/* Stage-wise change */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <h3 className="text-sm font-semibold text-gray-700 px-4 pt-3 pb-2">Stage-wise change (villas completed, of {plots.length})</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Stage</th>
                <th className="px-4 py-2 text-center font-semibold">End of {formatDay(prevDay)}</th>
                <th className="px-4 py-2 text-center font-semibold">End of {formatDay(reportDay)}</th>
                <th className="px-4 py-2 text-center font-semibold">Change</th>
              </tr>
            </thead>
            <tbody>
              {stageRows.map((r) => (
                <tr key={r.key} className="border-t border-gray-100">
                  <td className="px-4 py-1.5 text-gray-800">{r.label}</td>
                  <td className="px-4 py-1.5 text-center text-gray-600">{r.before}</td>
                  <td className="px-4 py-1.5 text-center text-gray-900 font-medium">{r.after}</td>
                  <td className={`px-4 py-1.5 text-center font-semibold ${r.change > 0 ? "text-green-700" : "text-gray-400"}`}>{r.change > 0 ? `+${r.change}` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cluster-wise with villa numbers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {clusterRows.map((c) => (
          <div key={c.name} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2" style={{ background: `${c.color}14` }}>
              <h4 className="text-sm font-bold" style={{ color: c.color }}>{c.name}</h4>
              <span className="text-xs text-gray-600">{c.total} stage{c.total === 1 ? "" : "s"} · {c.villaCount} villa{c.villaCount === 1 ? "" : "s"}</span>
            </div>
            {c.byStage.length === 0 ? (
              <p className="px-4 py-3 text-xs text-gray-400">No work completed in this cluster.</p>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {c.byStage.map((r) => (
                    <tr key={r.label} className="border-t border-gray-100 align-top">
                      <td className="px-4 py-1.5 font-medium text-gray-800 whitespace-nowrap">{r.label}</td>
                      <td className="px-2 py-1.5 text-center text-gray-500 whitespace-nowrap">{r.villas.length}</td>
                      <td className="px-4 py-1.5 text-gray-700">{r.villas.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>

      {/* Villa-wise */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <h3 className="text-sm font-semibold text-gray-700 px-4 pt-3 pb-2">Villa-wise work completed</h3>
        {villaRows.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-gray-400">No work was marked complete on this day.</p>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 sticky top-0">
                <tr>
                  <th className="px-4 py-2 text-left font-semibold">Villa</th>
                  <th className="px-4 py-2 text-left font-semibold">Cluster</th>
                  <th className="px-4 py-2 text-left font-semibold">Stages completed</th>
                  <th className="px-4 py-2 text-left font-semibold">Updated by</th>
                </tr>
              </thead>
              <tbody>
                {villaRows.map((r) => (
                  <tr key={r.villa} className="border-t border-gray-100">
                    <td className="px-4 py-1.5 font-semibold text-gray-900">{r.villa}</td>
                    <td className="px-4 py-1.5 text-gray-700">{r.cluster}</td>
                    <td className="px-4 py-1.5 text-gray-700">{r.stages.join(", ")}</td>
                    <td className="px-4 py-1.5 text-gray-500">{r.by || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {approxCount > 0 && (
        <p className="text-xs text-amber-700">
          {approxCount} of these entries were saved before exact completion times were recorded, so their day is taken from the
          actual completion date or the last time the entry was edited.
        </p>
      )}
    </div>
  );
}
