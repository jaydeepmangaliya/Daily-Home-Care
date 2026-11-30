import { exec, query } from '../db/pool';
import { deleteDocumentFile } from '../common/uploads';
import { deletePhotoFile } from '../modules/carer/photo';
import { logger } from '../common/logger';

/**
 * DPDP retention: delete uploaded documents and photos of rejected applicants after 30 days.
 */
export async function purgeRejectedCarerFiles(retentionDays = 30): Promise<{ purgedCarers: number; deletedFiles: number }> {
  const rejectedCarers = await query<any>(
    `SELECT user_id, photo_file_key, photo_thumb_key, pending_photo_file_key, pending_photo_thumb_key
     FROM carer_profiles
     WHERE verification_status = 'rejected'
       AND rejected_at IS NOT NULL
       AND rejected_at < UTC_TIMESTAMP() - INTERVAL :days DAY`,
    { days: retentionDays },
  );

  let deletedFiles = 0;
  for (const c of rejectedCarers) {
    const docs = await query<{ id: number; file_key: string }>(
      'SELECT id, file_key FROM carer_documents WHERE carer_id = :cid',
      { cid: c.user_id },
    );
    for (const d of docs) {
      deleteDocumentFile(d.file_key);
      deletedFiles++;
    }
    if (docs.length > 0) {
      await exec('DELETE FROM carer_documents WHERE carer_id = :cid', { cid: c.user_id });
    }

    for (const key of [c.photo_file_key, c.photo_thumb_key, c.pending_photo_file_key, c.pending_photo_thumb_key]) {
      if (key) {
        deletePhotoFile(key);
        deletedFiles++;
      }
    }
    await exec(
      `UPDATE carer_profiles
       SET photo_file_key = NULL, photo_thumb_key = NULL,
           pending_photo_file_key = NULL, pending_photo_thumb_key = NULL,
           photo_status = 'none'
       WHERE user_id = :cid`,
      { cid: c.user_id },
    );
  }

  return { purgedCarers: rejectedCarers.length, deletedFiles };
}

export function startRejectedFilesPurgeJob(intervalMs = 6 * 60 * 60 * 1000): () => void {
  const timer = setInterval(() => {
    purgeRejectedCarerFiles(30)
      .then((r) => {
        if (r.deletedFiles > 0) logger.info(r, 'Purged expired files for rejected carer applicants');
      })
      .catch((err) => logger.warn({ err }, 'Rejected carer file purge failed'));
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
