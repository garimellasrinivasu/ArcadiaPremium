import api from "./api";

export type UpdateStatus = "DRAFT" | "SCHEDULED" | "SENDING" | "SENT" | "FAILED";

export interface ProjectUpdateListItem {
  id: number;
  projectName: string;
  updateMonth: string;
  newsletterNo: number | null;
  status: UpdateStatus;
  sendOn: string | null;
  sentAt: string | null;
  sentCount: number | null;
  failedCount: number | null;
  scheduledBy: string | null;
  createdBy: string | null;
  updatedAt: string | null;
  photoCount?: number;
}

export interface UpdatePhoto {
  id: number;
  caption: string | null;
  width: number | null;
  height: number | null;
  uploadedBy: string | null;
  uploadedAt: string | null;
}

export interface UpdateSection {
  id: number;
  title: string;
  description: string | null;
  sortOrder: number | null;
  photos: UpdatePhoto[];
}

export interface ProjectUpdateDetails extends ProjectUpdateListItem {
  introText: string | null;
  closingText: string | null;
  coverPhotoId: number | null;
  summaryJson: string | null;
  summaryAt: string | null;
  failedEmails: string | null;
  sections: UpdateSection[];
}

export interface UpdateRecipient {
  id: number;
  projectName: string;
  customerName: string | null;
  villaNumber: string | null;
  email: string;
  active: boolean;
}

const base = "/project-updates";

export const projectUpdateService = {
  list: async (project: string): Promise<ProjectUpdateListItem[]> =>
    (await api.get(base, { params: { project } })).data,
  get: async (id: number): Promise<ProjectUpdateDetails> => (await api.get(`${base}/${id}`)).data,
  create: async (projectName: string, updateMonth: string, sections: string[]): Promise<ProjectUpdateDetails> =>
    (await api.post(base, { projectName, updateMonth, sections })).data,
  update: async (id: number, body: Record<string, unknown>): Promise<ProjectUpdateDetails> =>
    (await api.put(`${base}/${id}`, body)).data,
  remove: async (id: number) => api.delete(`${base}/${id}`),
  uploadLogo: async (id: number, png: Blob) => {
    const fd = new FormData();
    fd.append("file", png, "logo.png");
    return api.put(`${base}/${id}/logo`, fd, { headers: { "Content-Type": "multipart/form-data" } });
  },

  addSection: async (id: number, title: string): Promise<ProjectUpdateDetails> =>
    (await api.post(`${base}/${id}/sections`, { title })).data,
  updateSection: async (sid: number, body: Record<string, unknown>) => (await api.put(`${base}/sections/${sid}`, body)).data,
  moveSection: async (sid: number, move: -1 | 1) => api.put(`${base}/sections/${sid}`, { move }),
  deleteSection: async (sid: number) => api.delete(`${base}/sections/${sid}`),

  addPhoto: async (sid: number, file: Blob, thumb: Blob, width: number, height: number, caption?: string) => {
    const fd = new FormData();
    fd.append("file", file, "photo.jpg");
    fd.append("thumb", thumb, "thumb.jpg");
    fd.append("width", String(width));
    fd.append("height", String(height));
    if (caption) fd.append("caption", caption);
    return (await api.post(`${base}/sections/${sid}/photos`, fd, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  updatePhoto: async (pid: number, body: Record<string, unknown>) => api.put(`${base}/photos/${pid}`, body),
  deletePhoto: async (pid: number) => api.delete(`${base}/photos/${pid}`),
  photoBlob: async (pid: number, size: "thumb" | "full"): Promise<Blob> =>
    (await api.get(`${base}/photos/${pid}/${size}`, { responseType: "blob" })).data,

  pdf: async (id: number): Promise<Blob> => (await api.get(`${base}/${id}/pdf`, { responseType: "blob", timeout: 180000 })).data,
  sendTest: async (id: number, email: string) => (await api.post(`${base}/${id}/send-test`, { email }, { timeout: 180000 })).data,
  schedule: async (id: number, sendOn: string): Promise<ProjectUpdateDetails> =>
    (await api.post(`${base}/${id}/schedule`, { sendOn })).data,
  unschedule: async (id: number): Promise<ProjectUpdateDetails> => (await api.post(`${base}/${id}/unschedule`)).data,
  sendNow: async (id: number): Promise<{ message: string; count: number }> =>
    (await api.post(`${base}/${id}/send-now`, {}, { timeout: 180000 })).data,

  recipients: async (project: string): Promise<UpdateRecipient[]> =>
    (await api.get(`${base}/recipients`, { params: { project } })).data,
  addRecipient: async (body: Partial<UpdateRecipient>): Promise<UpdateRecipient> =>
    (await api.post(`${base}/recipients`, body)).data,
  updateRecipient: async (id: number, body: Partial<UpdateRecipient>): Promise<UpdateRecipient> =>
    (await api.put(`${base}/recipients/${id}`, body)).data,
  deleteRecipient: async (id: number) => api.delete(`${base}/recipients/${id}`),
  importLines: async (projectName: string, text: string): Promise<{ added: number; skipped: number; invalid: string[] }> =>
    (await api.post(`${base}/recipients/import`, { projectName, text })).data,
  importBookings: async (projectName: string): Promise<{ added: number; skipped: number }> =>
    (await api.post(`${base}/recipients/import-bookings`, { projectName })).data,
};
