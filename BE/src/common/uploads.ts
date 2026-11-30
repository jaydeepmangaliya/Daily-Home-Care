import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import multer from 'multer';
import { ApiError } from './errors';

export const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads/docs');
export const MAX_DOC_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

export const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOC_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME[file.mimetype]) {
      return cb(new ApiError(400, 'INVALID_FILE_TYPE', 'Upload JPG, PNG, WebP, or PDF only'));
    }
    cb(null, true);
  },
});

/** Save uploaded document inside private uploads folder (never publicly served). */
export function saveCarerDocumentFile(carerId: number, file: Express.Multer.File): { fileKey: string; ext: string } {
  const ext = ALLOWED_MIME[file.mimetype];
  if (!ext) throw new ApiError(400, 'INVALID_FILE_TYPE', 'Upload JPG, PNG, WebP, or PDF only');
  const relDir = String(carerId);
  const fileName = `${randomUUID()}${ext}`;
  const fullDir = path.join(UPLOADS_ROOT, relDir);
  fs.mkdirSync(fullDir, { recursive: true });
  fs.writeFileSync(path.join(fullDir, fileName), file.buffer);
  return { fileKey: `${relDir}/${fileName}`, ext };
}

/** Resolve a stored fileKey safely without allowing path traversal. */
export function resolveDocumentPath(fileKey: string): string {
  const full = path.resolve(UPLOADS_ROOT, fileKey);
  if (!full.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new ApiError(400, 'INVALID_FILE_KEY', 'Invalid file key');
  }
  return full;
}

export function deleteDocumentFile(fileKey: string) {
  try {
    const full = resolveDocumentPath(fileKey);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore cleanup errors
  }
}
