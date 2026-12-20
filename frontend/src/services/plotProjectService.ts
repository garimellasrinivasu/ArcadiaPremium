import api from "./api";

export type ReviewStatus = "TO_REVIEW" | "SHORTLISTED" | "ON_HOLD" | "REJECTED";
export type FileCategory = "PHOTO" | "VIDEO" | "BROCHURE" | "LAYOUT" | "PRICE_LIST" | "APPROVAL" | "OTHER";

export interface PlotProject {
  id: number; name: string; developer?: string | null; stage?: string | null; visitDate?: string | null;
  location?: string | null; distanceKm?: number | null; latitude?: number | null; longitude?: number | null; mapLink?: string | null; connectivity?: string | null;
  totalAcres?: number | null; totalPlots?: number | null; plotsAvailable?: number | null; minPlotSize?: number | null; maxPlotSize?: number | null;
  pricePerSqYd?: number | null; otherCharges?: string | null; offers?: string | null;
  approval?: string | null; approvalNo?: string | null; reraNo?: string | null;
  amenities?: string | null; roadWidth?: string | null; developmentStatus?: string | null; contactName?: string | null; contactPhone?: string | null;
  rating?: number | null; strengths?: string | null; weaknesses?: string | null; remarks?: string | null;
  ourProject?: boolean | null;
  reviewStatus: ReviewStatus; reviewNote?: string | null; reviewedBy?: string | null; reviewedAt?: string | null;
  createdBy?: string | null; createdAt?: string | null; updatedBy?: string | null; updatedAt?: string | null;
}
export interface PlotRow { project: PlotProject; fileCounts: Partial<Record<FileCategory, number>>; cover?: string | null }
export interface PlotFile {
  id: number; category: FileCategory; kind: "IMAGE" | "VIDEO" | "DOCUMENT"; name: string; contentType: string; sizeBytes: number; caption?: string | null;
  status: "READY" | "PROCESSING" | "FAILED"; statusNote?: string | null; uploadedBy?: string | null; uploadedByEmail?: string | null; uploadedAt: string;
  thumb?: string | null; url: string; downloadUrl: string;
}

const base = "/plot-projects";
export const errorText = (e: any): string =>
  e?.response?.data?.error || (e?.response?.status === 403 ? "You don't have access to do this" : e?.response ? "Something went wrong. Please try again." : "No connection. Please check the network and try again.");

/** Small preview for the photo grid. iPhone HEIC photos are also turned into a full-size JPG where the browser can read them. */
async function prepareImage(file: File): Promise<{ file: File; thumb?: Blob }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const draw = (max: number, quality: number) => new Promise<Blob | null>((done) => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(done, "image/jpeg", quality);
    });
    const thumb = (await draw(640, 0.8)) ?? undefined;
    if (/\.hei[cf]$/i.test(file.name)) {
      const jpg = await draw(4096, 0.92);
      if (jpg) return { file: new File([jpg], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" }), thumb };
    }
    return { file, thumb };
  } catch {
    return { file }; // the server decides whether it can take the original
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const plotProjectService = {
  list: async (): Promise<PlotRow[]> => (await api.get(base)).data,
  get: async (id: number): Promise<{ project: PlotProject; files: PlotFile[] }> => (await api.get(`${base}/${id}`)).data,
  save: async (id: number | null, body: Partial<PlotProject>): Promise<PlotProject> =>
    (id ? await api.put(`${base}/${id}`, body) : await api.post(base, body)).data,
  review: async (id: number, status: ReviewStatus, note: string): Promise<PlotProject> => (await api.put(`${base}/${id}/review`, { status, note })).data,
  setOurs: async (id: number): Promise<PlotProject> => (await api.put(`${base}/${id}/ours`)).data,
  remove: async (id: number) => { await api.delete(`${base}/${id}`); },
  upload: async (id: number, category: FileCategory, original: File, onProgress: (pct: number) => void): Promise<PlotFile> => {
    const isImage = original.type.startsWith("image/") || /\.hei[cf]$/i.test(original.name);
    const { file, thumb } = isImage ? await prepareImage(original) : { file: original, thumb: undefined };
    const form = new FormData();
    form.append("category", category);
    form.append("file", file, file.name);
    if (thumb) form.append("thumb", thumb, "thumb.jpg");
    return (await api.post(`${base}/${id}/files`, form, { onUploadProgress: (e) => onProgress(e.total ? Math.round((e.loaded / e.total) * 100) : 0) })).data;
  },
  caption: async (fileId: number, caption: string): Promise<PlotFile> => (await api.put(`${base}/files/${fileId}`, { caption })).data,
  removeFile: async (fileId: number) => { await api.delete(`${base}/files/${fileId}`); },
};
