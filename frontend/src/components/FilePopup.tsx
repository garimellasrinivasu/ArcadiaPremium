import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import api from "../services/api";
import FilePreview from "./FilePreview";

/** Pop-up over the page that shows a stored file (PDF, photo, Word, Excel…), fetched with the login token. */
function FilePopup({ path, name, onClose }: { path: string; name: string; onClose: () => void }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api.get(path, { responseType: "blob" })
      .then((r) => setBlob(r.data as Blob))
      .catch(() => setErr("The file could not be opened. Please try again."));
  }, [path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; };
  }, [onClose]);

  const download = () => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name || "attachment";
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-black/60 flex items-center justify-center p-2 sm:p-6" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-5xl h-full max-h-[92vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-3 py-2 border-b bg-gray-50">
          <span className="font-semibold text-sm truncate flex-1" title={name}>📎 {name}</span>
          <button onClick={download} disabled={!blob} className="px-3 py-1 text-sm rounded border bg-white hover:bg-gray-100 disabled:opacity-50">⬇ Download</button>
          <button onClick={onClose} className="px-3 py-1 text-sm rounded bg-gray-800 text-white hover:bg-gray-700" aria-label="Close">✕ Close</button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto bg-gray-100">
          {err ? <div className="p-6 text-sm text-red-600">{err}</div>
            : !blob ? <div className="p-6 text-sm text-gray-500">Opening…</div>
            : <FilePreview blob={blob} fileName={name} contentType={blob.type || ""} />}
        </div>
      </div>
    </div>
  );
}

/** Open the pop-up from anywhere, e.g. openFilePopup(`/finance-approvals/invoices/5/attachment`, "bill.pdf"). */
export function openFilePopup(path: string, name: string) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = () => { root.unmount(); host.remove(); };
  root.render(<FilePopup path={path} name={name} onClose={close} />);
}
