/**
 * Object storage (S3-compatible) — Cloudflare R2 or DigitalOcean Spaces.
 *
 * Provides upload / download / delete helpers for persistent file storage (the enterprise
 * document library: contracts, SOC reports, certs, DPAs — a DORA audit requires retaining the
 * SOURCE document, not just its extracted text). All keys are prefixed with
 * organizations/{orgId}/... to enforce org-level isolation.
 *
 * Backend selection (first configured wins): **Cloudflare R2** (R2_* env, S3-compatible, region
 * 'auto') → else **DigitalOcean Spaces** (DO_SPACES_*). Gracefully no-ops when neither is set.
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import logger from './logger.js';

const {
  // Cloudflare R2 (preferred when present) — S3-compatible, region must be 'auto'.
  R2_ENDPOINT,
  R2_BUCKET,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_REGION = 'auto',
  // DigitalOcean Spaces (fallback).
  DO_SPACES_KEY,
  DO_SPACES_SECRET,
  DO_SPACES_ENDPOINT,
  DO_SPACES_BUCKET,
  DO_SPACES_REGION = 'fra1',
} = process.env;

// Resolve the active backend: R2 first, then Spaces. One abstraction over both.
const r2Configured = !!(R2_ENDPOINT && R2_BUCKET && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY);
const spacesConfigured = !!(DO_SPACES_KEY && DO_SPACES_SECRET && DO_SPACES_ENDPOINT && DO_SPACES_BUCKET);

const backend = r2Configured
  ? {
      name: 'r2',
      endpoint: R2_ENDPOINT as string,
      region: R2_REGION,
      bucket: R2_BUCKET as string,
      accessKeyId: R2_ACCESS_KEY_ID as string,
      secretAccessKey: R2_SECRET_ACCESS_KEY as string,
    }
  : spacesConfigured
    ? {
        name: 'spaces',
        endpoint: DO_SPACES_ENDPOINT as string,
        region: DO_SPACES_REGION,
        bucket: DO_SPACES_BUCKET as string,
        accessKeyId: DO_SPACES_KEY as string,
        secretAccessKey: DO_SPACES_SECRET as string,
      }
    : null;

const BUCKET = backend?.bucket;

/**
 * Returns true when an object-storage backend (R2 or Spaces) is configured.
 */
export function isStorageConfigured() {
  return backend !== null;
}

const s3 = backend
  ? new S3Client({
      endpoint: backend.endpoint,
      region: backend.region,
      credentials: {
        accessKeyId: backend.accessKeyId,
        secretAccessKey: backend.secretAccessKey,
      },
    })
  : null;

/**
 * Build the Spaces object key for a data source file.
 * organizations/{orgId}/workspaces/{wsId}/datasources/{dsId}/{fileName}
 */
export function buildDataSourceKey(
  orgId: string,
  workspaceId: string,
  dataSourceId: string,
  fileName: string
) {
  return `organizations/${orgId}/workspaces/${workspaceId}/datasources/${dataSourceId}/${fileName}`;
}

/**
 * Build the Spaces object key for an assessment document.
 * organizations/{orgId}/workspaces/{wsId}/assessments/{assessmentId}/{index}_{fileName}
 */
export function buildAssessmentFileKey(opts: {
  orgId: string;
  workspaceId: string;
  assessmentId: string;
  docIndex: number;
  fileName: string;
}) {
  const { orgId, workspaceId, assessmentId, docIndex, fileName } = opts;
  return `organizations/${orgId}/workspaces/${workspaceId}/assessments/${assessmentId}/${docIndex}_${fileName}`;
}

/**
 * Build the object key for an arrangement evidence file (the enterprise vendor-document library).
 * organizations/{orgId}/arrangements/{arrId}/evidence/{timestamp}_{fileName}
 */
export function buildEvidenceKey(orgId: string, arrangementId: string, fileName: string) {
  const safe = (fileName || 'document').replace(/[^\w.\-]+/g, '_');
  return `organizations/${orgId}/arrangements/${arrangementId}/evidence/${Date.now()}_${safe}`;
}

/**
 * Upload a buffer to Spaces.
 * @param {string} key - Object key (path in bucket)
 * @param {Buffer} buffer - File contents
 * @param {string} mimeType - Content-Type header
 * @returns {Promise<string>} The key that was uploaded
 * @throws {Error} If storage is not configured or upload fails
 */
export async function uploadFile(
  key: string,
  buffer: Buffer,
  mimeType = 'application/octet-stream'
) {
  if (!s3) throw new Error('Storage not configured');
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: buffer,
      ContentType: mimeType,
      ACL: 'private',
    })
  );
  logger.info('File uploaded to Spaces', { key });
  return key;
}

/**
 * Download a file from Spaces as a readable stream.
 * Pipe the returned stream directly to an Express response.
 * @param {string} key - Object key
 * @returns {Promise<import('stream').Readable>} Node.js readable stream
 * @throws {Error} If storage is not configured or object not found
 */
export async function downloadFileStream(key: string) {
  if (!s3) throw new Error('Storage not configured');
  const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return response.Body;
}

/**
 * Delete a file from Spaces. No-op if storage is not configured.
 * @param {string} key - Object key
 */
export async function deleteFile(key: string) {
  if (!s3) return;
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  logger.info('File deleted from Spaces', { key });
}
