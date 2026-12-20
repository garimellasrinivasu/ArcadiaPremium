import type { FileCategory, PlotProject, ReviewStatus } from "../../services/plotProjectService";

export const STAGES = ["Pre-launch", "Selling now", "Almost sold", "Sold out"];
export const APPROVALS = ["DTCP", "HMDA", "Gram Panchayat", "Applied, not yet approved", "Not approved", "Not known"];
export const AMENITIES = ["BT roads", "CC roads", "Underground drainage", "Open drains", "Electricity", "Street lights", "Water supply", "Overhead tank",
  "Avenue plantation", "Parks", "Children's play area", "Clubhouse", "Swimming pool", "Compound wall", "Entrance arch", "Security", "CCTV", "Fencing for plots"];

export const REVIEW: Record<ReviewStatus, { label: string; icon: string; cls: string }> = {
  TO_REVIEW: { label: "To review", icon: "●", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  SHORTLISTED: { label: "Shortlisted", icon: "✓", cls: "bg-green-50 text-green-800 border-green-200" },
  ON_HOLD: { label: "On hold", icon: "‖", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  REJECTED: { label: "Not suitable", icon: "✕", cls: "bg-gray-100 text-gray-700 border-gray-300" },
};
/** Our own project is the reference for the others, so it isn't reviewed */
export function ProjectBadge({ project: p }: { project: PlotProject }) {
  return p.ourProject ? <span className="inline-flex items-center rounded-full bg-arcadia-800 px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-white">Our project</span> : <ReviewBadge status={p.reviewStatus} />;
}
export function ReviewBadge({ status }: { status: ReviewStatus }) {
  const r = REVIEW[status];
  return <span className={`inline-flex items-center gap-1 border rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${r.cls}`}><span aria-hidden>{r.icon}</span>{r.label}</span>;
}

const DOCS = ".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx";
export const GROUPS: { key: FileCategory; label: string; short: string; hint: string; accept: string }[] = [
  { key: "PHOTO", label: "Site photos", short: "photo", hint: "Entrance, roads, plots, amenities, surroundings", accept: "image/*" },
  { key: "VIDEO", label: "Site videos", short: "video", hint: "Drive-in, walk around, drone (up to 1 GB each)", accept: "video/*" },
  { key: "BROCHURE", label: "Brochures", short: "brochure", hint: "PDF or photos of each page", accept: DOCS },
  { key: "LAYOUT", label: "Layout plan", short: "layout", hint: "Plot layout and master plan", accept: DOCS },
  { key: "PRICE_LIST", label: "Price list", short: "price list", hint: "Price sheet, offers, payment plan", accept: DOCS },
  { key: "APPROVAL", label: "Approval papers", short: "approval paper", hint: "DTCP / HMDA, RERA, title papers", accept: DOCS },
  { key: "OTHER", label: "Other files", short: "other file", hint: "Anything else useful", accept: DOCS },
];

/** Zaheerabad town */
const ZHB = { lat: 17.6814, lng: 77.6074 };
export function kmFromZaheerabad(lat: number, lng: number) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat - ZHB.lat) * r) / 2) ** 2 + Math.cos(lat * r) * Math.cos(ZHB.lat * r) * Math.sin(((lng - ZHB.lng) * r) / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(a)) * 10) / 10;
}

const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const n = (v?: number | null, unit = "") => (v == null ? "–" : num.format(v) + unit);
export const rs = (v?: number | null) => (v == null ? "–" : "₹" + num.format(v));
export const rsShort = (v: number | null) =>
  v == null ? "–" : v >= 1e7 ? `₹${num.format(Math.round(v / 1e5) / 100)} Cr` : v >= 1e5 ? `₹${num.format(Math.round(v / 1e3) / 100)} L` : rs(Math.round(v));
export const plotSizes = (p: PlotProject) =>
  p.minPlotSize == null && p.maxPlotSize == null ? "–"
    : p.minPlotSize != null && p.maxPlotSize != null && p.minPlotSize !== p.maxPlotSize ? `${num.format(p.minPlotSize)}–${num.format(p.maxPlotSize)} sq yd`
      : `${num.format((p.minPlotSize ?? p.maxPlotSize)!)} sq yd`;
/** Price of the smallest plot at the quoted rate, before other charges */
export const startPrice = (p: PlotProject) => (p.minPlotSize && p.pricePerSqYd ? p.minPlotSize * p.pricePerSqYd : null);
export const mapUrl = (p: PlotProject) =>
  p.latitude != null && p.longitude != null ? `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}` : p.mapLink || null;
export const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const stars = (r?: number | null) => (r ? "★".repeat(r) + "☆".repeat(5 - r) : "–");
