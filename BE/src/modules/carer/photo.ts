import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import multer from 'multer';
import sharp from 'sharp';
import { ApiError } from '../../common/errors';
import { CARER_LIMITS } from './safety';

export const PHOTOS_ROOT = path.resolve(__dirname, '../../../uploads/photos');

const ALLOWED_PHOTO_MIME = new Set(['image/jpeg', 'image/png']);

export const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CARER_LIMITS.PHOTO_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_PHOTO_MIME.has(file.mimetype)) {
      return cb(new ApiError(400, 'INVALID_PHOTO_TYPE', 'Upload a JPG or PNG photo only (max 5 MB)'));
    }
    cb(null, true);
  },
});

/**
 * Validates min dimensions (>= 400x400), strips EXIF metadata, and writes
 * both an 800x800 square image and a 200x200 thumbnail into private storage.
 */
export async function processAndSaveCarerPhoto(
  carerId: number,
  file: Express.Multer.File,
): Promise<{ fileKey: string; thumbKey: string }> {
  if (!ALLOWED_PHOTO_MIME.has(file.mimetype)) {
    throw new ApiError(400, 'INVALID_PHOTO_TYPE', 'Upload a JPG or PNG photo only (max 5 MB)');
  }
  if (file.size > CARER_LIMITS.PHOTO_MAX_BYTES) {
    throw new ApiError(400, 'FILE_TOO_LARGE', 'Photo must be 5 MB or smaller');
  }

  let meta: sharp.Metadata;
  try {
    meta = await sharp(file.buffer).metadata();
  } catch {
    throw new ApiError(400, 'INVALID_IMAGE', 'Could not read image file');
  }

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < CARER_LIMITS.PHOTO_MIN_PX || height < CARER_LIMITS.PHOTO_MIN_PX) {
    throw new ApiError(
      400,
      'PHOTO_TOO_SMALL',
      `Photo is too small (${width}x${height}). Minimum size is ${CARER_LIMITS.PHOTO_MIN_PX}x${CARER_LIMITS.PHOTO_MIN_PX} px.`,
    );
  }

  const relDir = String(carerId);
  const fullDir = path.join(PHOTOS_ROOT, relDir);
  fs.mkdirSync(fullDir, { recursive: true });

  const id = randomUUID();
  const mainName = `${id}_800.jpg`;
  const thumbName = `${id}_200.jpg`;

  // .rotate() honors EXIF orientation; omitting .withMetadata() strips all EXIF/GPS tags cleanly.
  await Promise.all([
    sharp(file.buffer)
      .rotate()
      .resize(800, 800, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 86, mozjpeg: true })
      .toFile(path.join(fullDir, mainName)),
    sharp(file.buffer)
      .rotate()
      .resize(200, 200, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(path.join(fullDir, thumbName)),
  ]);

  return {
    fileKey: `${relDir}/${mainName}`,
    thumbKey: `${relDir}/${thumbName}`,
  };
}

export function resolvePhotoPath(fileKey: string): string {
  const full = path.resolve(PHOTOS_ROOT, fileKey);
  if (!full.startsWith(PHOTOS_ROOT + path.sep)) {
    throw new ApiError(400, 'INVALID_FILE_KEY', 'Invalid photo key');
  }
  return full;
}

export function deletePhotoFile(fileKey: string | null | undefined) {
  if (!fileKey) return;
  try {
    const full = resolvePhotoPath(fileKey);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore cleanup errors
  }
}
