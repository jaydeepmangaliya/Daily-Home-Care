import { useEffect, useState } from 'react';
import {
  AlertCircle, Download, ExternalLink, FileText, Loader2, Maximize2, Minimize2, RefreshCw, X,
} from 'lucide-react';
import { fetchAuthenticatedBlob } from '../api';

export const DOC_TYPE_LABELS: Record<string, string> = {
  aadhaar: 'Masked Aadhaar (Govt ID)',
  pan: 'PAN Card (Govt ID)',
  police: 'Police Verification',
  certificate: 'Care / Nursing / Physio Certificate',
  photo: 'Profile Photo / Selfie',
};

export interface KycDocItem {
  id: string;
  docType: 'aadhaar' | 'pan' | 'certificate' | 'police' | 'photo' | string;
  idLast4?: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'pending' | 'approved' | 'rejected' | string;
  rejectReason?: string | null;
  uploadedAt?: string;
  reviewedAt?: string | null;
}

interface InlineDocumentPreviewProps {
  /** Authenticated API path, e.g. `/admin/documents/${id}/file` or `/carer/documents/${id}/file` */
  filePath: string;
  fileName: string;
  mimeType?: string;
  heightClass?: string;
}

/**
 * Fetches a private KYC document using Bearer auth and renders it inline
 * (image with zoom toggle or embedded PDF viewer) with Download & New Tab fallback.
 */
export function InlineDocumentPreview({
  filePath,
  fileName,
  mimeType,
  heightClass = 'h-[360px]',
}: InlineDocumentPreviewProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>(mimeType ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoomed, setZoomed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    let cleanup: (() => void) | null = null;
    setLoading(true);
    setError('');
    setBlobUrl(null);
    setZoomed(false);

    fetchAuthenticatedBlob(filePath)
      .then((res) => {
        if (!active) {
          res.revoke();
          return;
        }
        cleanup = res.revoke;
        setBlobUrl(res.url);
        setResolvedMime(res.mimeType || mimeType || '');
      })
      .catch((e: any) => {
        if (active) setError(e?.message || 'Could not load document preview');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      cleanup?.();
    };
  }, [filePath, mimeType, reloadKey]);

  const isPdf = resolvedMime.includes('pdf') || fileName.toLowerCase().endsWith('.pdf');
  const isImage = resolvedMime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(fileName);

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900/5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-bold text-slate-700">
          <FileText className="h-4 w-4 shrink-0 text-brand-600" />
          <span className="truncate">{fileName}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {isImage && blobUrl && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-brand-500"
            >
              {zoomed ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              {zoomed ? 'Fit' : 'Zoom'}
            </button>
          )}
          {blobUrl && (
            <>
              <a
                href={blobUrl}
                download={fileName}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-brand-500"
              >
                <Download className="h-3.5 w-3.5" /> Save
              </a>
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-800 hover:bg-brand-100"
              >
                <ExternalLink className="h-3.5 w-3.5" /> New tab
              </a>
            </>
          )}
        </div>
      </div>

      {/* Content Area */}
      <div className={`relative flex w-full items-center justify-center overflow-auto bg-slate-100/80 ${heightClass}`}>
        {loading && (
          <div className="flex flex-col items-center gap-2 text-xs font-semibold text-slate-500">
            <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
            Loading encrypted document preview…
          </div>
        )}

        {!loading && error && (
          <div className="flex flex-col items-center gap-2 p-6 text-center">
            <AlertCircle className="h-7 w-7 text-rose-500" />
            <div className="text-sm font-bold text-rose-700">{error}</div>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          </div>
        )}

        {!loading && !error && blobUrl && isImage && (
          <img
            src={blobUrl}
            alt={fileName}
            onClick={() => setZoomed((z) => !z)}
            className={`cursor-zoom-in transition-all ${
              zoomed ? 'max-w-none w-[160%] cursor-zoom-out p-2' : 'max-h-full max-w-full object-contain p-3'
            }`}
          />
        )}

        {!loading && !error && blobUrl && isPdf && (
          <iframe
            src={blobUrl}
            title={fileName}
            className="h-full w-full border-0 bg-white"
          />
        )}

        {!loading && !error && blobUrl && !isImage && !isPdf && (
          <div className="p-6 text-center text-sm text-slate-600">
            <p className="font-semibold">Preview unavailable for this file format.</p>
            <a
              href={blobUrl}
              download={fileName}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-bold text-white"
            >
              <Download className="h-4 w-4" /> Download {fileName}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

interface DocumentPreviewModalProps {
  doc: KycDocItem | null;
  filePath: string | null;
  onClose: () => void;
}

export function DocumentPreviewModal({ doc, filePath, onClose }: DocumentPreviewModalProps) {
  if (!doc || !filePath) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              {DOC_TYPE_LABELS[doc.docType] ?? doc.docType.toUpperCase()}
              {doc.idLast4 ? ` (••••${doc.idLast4})` : ''}
            </h3>
            <p className="text-xs font-semibold text-slate-500">
              {doc.originalName} · {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <InlineDocumentPreview
          filePath={filePath}
          fileName={doc.originalName}
          mimeType={doc.mimeType}
          heightClass="h-[62vh]"
        />

        {doc.status === 'rejected' && doc.rejectReason && (
          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-bold text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <div className="uppercase tracking-wide text-[10px] text-rose-600">Admin Rejection Feedback</div>
              <div className="mt-0.5 text-sm">{doc.rejectReason}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
