import type { Request, Response, NextFunction } from "express";
import multer from 'multer';
import path from 'path';
import { AppError } from '../utils/index.js';
import { uploadLimiter } from './ragRateLimiter.js';

/**
 * Run the upload burst limiter (DoS F2) BEFORE multer parses the body, so a rate-limited request never
 * buffers its file(s) into memory. If allowed, `proceed` runs the real multer middleware.
 */
function withUploadLimit(
  req: Request,
  res: Response,
  next: NextFunction,
  proceed: () => void,
): void {
  uploadLimiter(req as never, res as never, ((err?: unknown) => (err ? next(err as Error) : proceed())) as never);
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
  'application/vnd.ms-excel', // .xls
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
  // Images (RTV-14 Phase 1) — OCR'd via Docling during ingestion.
  'image/png',
  'image/jpeg', // .jpg / .jpeg
  'image/tiff', // .tif / .tiff
  'image/bmp',
  'image/gif',
  'image/webp',
  // Plain-text / Markdown evidence (exported clause lists, DPAs, attestations) — parsed as UTF-8.
  'text/plain',
  'text/markdown',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.xlsx',
  '.xls',
  '.docx',
  '.png',
  '.jpg',
  '.jpeg',
  '.tif',
  '.tiff',
  '.bmp',
  '.gif',
  '.webp',
  '.txt',
  '.text',
  '.md',
  '.markdown',
]);

const MAX_FILE_SIZE_MB = 25;
const MAX_FILES_PER_UPLOAD = 5;

const storage = multer.memoryStorage();

// Text extensions whose MIME many clients/browsers mislabel as application/octet-stream (or omit) —
// for these, trust the extension (don't also require a recognised text MIME). Binary types still
// require a matching MIME (an octet-stream .pdf stays rejected).
const TEXT_EXTENSIONS = new Set(['.txt', '.text', '.md', '.markdown']);
const LENIENT_MIME = new Set(['application/octet-stream', '', 'application/x-markdown']);

function fileFilter(_req: any, file: any, cb: any) {
  const ext = path.extname(file.originalname).toLowerCase();
  const mime = file.mimetype || '';
  const extOk = ALLOWED_EXTENSIONS.has(ext);
  const mimeOk =
    ALLOWED_MIME_TYPES.has(mime) || (TEXT_EXTENSIONS.has(ext) && LENIENT_MIME.has(mime));

  if (!extOk || !mimeOk) {
    return cb(
      new AppError(
        `Unsupported file type: ${ext} (${mime || 'no MIME'}). Allowed: pdf, xlsx, xls, docx, png, jpg, tiff, bmp, gif, webp, txt, md`,
        400
      )
    );
  }

  cb(null, true);
}

export const uploadAssessmentFiles = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
    files: MAX_FILES_PER_UPLOAD,
  },
}).array('files', MAX_FILES_PER_UPLOAD);

// Single-file upload for AI-assisted intake (RTV-34) — one contract, field `contract`.
const uploadContract = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE_MB * 1024 * 1024, files: 1 },
}).single('contract');

/** Runs multer for a single `contract` file, converting MulterError → AppError. */
export function contractUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  withUploadLimit(req, res, next, () =>
    uploadContract(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(`File too large. Max size is ${MAX_FILE_SIZE_MB}MB`, 400));
        }
        return next(new AppError(`Upload error: ${err.message}`, 400));
      }
      if (err) return next(err);
      next();
    }),
  );
}

// Bulk estate import (RTV-69) — one CSV/XLSX/XLS spreadsheet, field `estate`. CSV is allowed here
// (it is not in the contract/assessment allow-lists) with its several real-world mime types.
const ESTATE_EXTENSIONS = new Set(['.csv', '.xlsx', '.xls']);
const ESTATE_MIME_TYPES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel', // browsers often send this for .csv too
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', // some clients label .csv as text/plain
  'application/octet-stream', // fallback some clients use
]);
const uploadEstate = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_MB * 1024 * 1024, files: 1 },
  fileFilter(_req: any, file: any, cb: any) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ESTATE_EXTENSIONS.has(ext) || !ESTATE_MIME_TYPES.has(file.mimetype)) {
      return cb(
        new AppError(`Unsupported estate file: ${ext} (${file.mimetype}). Allowed: csv, xlsx, xls`, 400)
      );
    }
    cb(null, true);
  },
}).single('estate');

/** Runs multer for a single `estate` spreadsheet (csv/xlsx/xls), converting MulterError → AppError. */
export function estateUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  withUploadLimit(req, res, next, () =>
    uploadEstate(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(`File too large. Max size is ${MAX_FILE_SIZE_MB}MB`, 400));
        }
        return next(new AppError(`Upload error: ${err.message}`, 400));
      }
      if (err) return next(err);
      next();
    }),
  );
}

// Generic AI-ingestion discovery (RTV-106) — one CSV/XLSX/XLS export, field `file`. Same allow-list as
// the estate import (spreadsheet formats + their messy real-world mime types). OPTIONAL: the generic
// endpoints also accept a pasted JSON array in the body, so no file is required.
const uploadGenericFile = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_MB * 1024 * 1024, files: 1 },
  fileFilter(_req: any, file: any, cb: any) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ESTATE_EXTENSIONS.has(ext) || !ESTATE_MIME_TYPES.has(file.mimetype)) {
      return cb(new AppError(`Unsupported file: ${ext} (${file.mimetype}). Allowed: csv, xlsx, xls`, 400));
    }
    cb(null, true);
  },
}).single('file');

/** Runs multer for an OPTIONAL single `file` (csv/xlsx/xls) — generic discovery ingestion (RTV-106). */
export function genericUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  withUploadLimit(req, res, next, () =>
    uploadGenericFile(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(`File too large. Max size is ${MAX_FILE_SIZE_MB}MB`, 400));
        }
        return next(new AppError(`Upload error: ${err.message}`, 400));
      }
      if (err) return next(err);
      next();
    }),
  );
}

/**
 * Express middleware that runs multer and converts MulterError to AppError.
 * Place this in the route chain before validateBody and the controller.
 */
export function assessmentUploadMiddleware(req: Request, res: Response, next: NextFunction) {
  withUploadLimit(req, res, next, () =>
    uploadAssessmentFiles(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError(`File too large. Max size is ${MAX_FILE_SIZE_MB}MB`, 400));
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          return next(
            new AppError(`Too many files. Max ${MAX_FILES_PER_UPLOAD} files per upload`, 400)
          );
        }
        return next(new AppError(`Upload error: ${err.message}`, 400));
      }
      if (err) return next(err);
      next();
    }),
  );
}
