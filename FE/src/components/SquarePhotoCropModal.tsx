import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Crop, X, ZoomIn } from 'lucide-react';
import { useI18n } from '../i18n';

interface SquarePhotoCropModalProps {
  file: File;
  onCancel: () => void;
  onCropped: (croppedFile: File) => void;
}

const PREVIEW_SIZE = 260;
const OUTPUT_SIZE = 800;
const MIN_DIMENSION = 400;

export function SquarePhotoCropModal({ file, onCancel, onCropped }: SquarePhotoCropModalProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth < MIN_DIMENSION || image.naturalHeight < MIN_DIMENSION) {
        setError(`Photo is too small (${image.naturalWidth}×${image.naturalHeight} px). Please choose a clearer photo at least 400×400 px.`);
      } else {
        setError('');
        setImg(image);
      }
    };
    image.onerror = () => setError('Could not read image file. Please select a JPG or PNG photo.');
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const drawToCanvas = (canvas: HTMLCanvasElement, size: number) => {
    if (!img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, size, size);

    const baseScale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
    const scale = baseScale * zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const ratio = size / PREVIEW_SIZE;
    const maxOffsetX = Math.max(0, (drawW - size) / 2);
    const maxOffsetY = Math.max(0, (drawH - size) / 2);
    const clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, offset.x * ratio));
    const clampedY = Math.max(-maxOffsetY, Math.min(maxOffsetY, offset.y * ratio));
    const dx = (size - drawW) / 2 + clampedX;
    const dy = (size - drawH) / 2 + clampedY;

    ctx.drawImage(img, dx, dy, drawW, drawH);
  };

  useEffect(() => {
    if (canvasRef.current && img) {
      drawToCanvas(canvasRef.current, PREVIEW_SIZE);
    }
  }, [img, zoom, offset]);

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragRef.current) return;
    setOffset({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  function handleConfirm() {
    if (!img) return;
    const out = document.createElement('canvas');
    out.width = OUTPUT_SIZE;
    out.height = OUTPUT_SIZE;
    drawToCanvas(out, OUTPUT_SIZE);
    out.toBlob(
      (blob) => {
        if (!blob) {
          setError('Could not process cropped photo. Please try again.');
          return;
        }
        const croppedFile = new File([blob], 'carer-photo.jpg', { type: 'image/jpeg' });
        onCropped(croppedFile);
      },
      'image/jpeg',
      0.9,
    );
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Crop className="h-5 w-5 text-brand-600" />
            <span>Square Photo Crop</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-1 text-sm text-slate-600">
          Drag to center your face inside the square. Saved at 800×800 px with EXIF removed.
        </p>

        {error ? (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center">
            <div className="relative overflow-hidden rounded-2xl border-2 border-brand-600 shadow-inner">
              <canvas
                ref={canvasRef}
                width={PREVIEW_SIZE}
                height={PREVIEW_SIZE}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                className="block touch-none cursor-grab active:cursor-grabbing"
              />
            </div>

            <div className="mt-4 flex w-full items-center gap-3">
              <ZoomIn className="h-4 w-4 shrink-0 text-slate-500" />
              <input
                type="range"
                min={1}
                max={2.5}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full accent-brand-600"
              />
              <span className="tnum text-xs font-bold text-slate-600">{zoom.toFixed(1)}×</span>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-12 flex-1 rounded-xl border border-slate-300 bg-white px-4 text-base font-bold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!!error || !img}
            onClick={handleConfirm}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-base font-bold text-white hover:bg-brand-700 disabled:opacity-40"
          >
            <Check className="h-5 w-5" /> {t('cropAndUpload')}
          </button>
        </div>
      </div>
    </div>
  );
}
