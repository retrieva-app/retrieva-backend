/**
 * Document conversion client (RTV-14 Phase 1 — Docling/Tier 2).
 *
 * Offloads document → Markdown conversion to the platform's in-cluster services
 * so ingestion is layout-aware and can OCR scanned pages, instead of the local
 * text-only parsers:
 *   - markitdown-proxy (ai ns :8000) — routes images → Docling OCR, and
 *     PDF/Office → MarkItDown (PyMuPDF: fast text + tables).
 *   - docling (ai ns :5001) — full layout + OCR; used directly as the OCR
 *     fallback for scanned / image-only PDFs (which PyMuPDF yields no text for).
 *
 * Governance: both targets are in the `ai` namespace and reachable only through
 * the backend-egress NetworkPolicy (ports 8000/5001). No direct external egress.
 * Feature-flagged via INGEST_USE_DOCLING so ingestion can fall back to the local
 * parsers instantly if the services are unavailable.
 */

import logger from './logger.js';
import CircuitBreaker from '../utils/core/circuitBreaker.js';

// Per-endpoint circuit breakers for the external conversion services (Indra / MarkItDown / Docling are
// independent, so one breaker each — a failing service OPENS and fails fast instead of waiting the full
// convert timeout every call, until a cool-down probe). A breaker-open error degrades to the caller's
// local text-only parser fallback (the same path used when a service is unreachable).
const convBreakers = new Map<string, CircuitBreaker>();
function convBreaker(key: string): CircuitBreaker {
  let b = convBreakers.get(key);
  if (!b) {
    b = new CircuitBreaker({ failureThreshold: 5, successThreshold: 2, timeout: 60000 });
    convBreakers.set(key, b);
  }
  return b;
}

const MARKITDOWN_URL =
  process.env.MARKITDOWN_URL || 'http://markitdown-proxy.ai.svc.cluster.local:8000';
const DOCLING_URL = process.env.DOCLING_URL || 'http://docling.ai.svc.cluster.local:5001';
// Indra OCR (shared-infra, CPU-only, in-perimeter — datalab-to). When INDRA_URL is set it REPLACES
// the in-cluster markitdown/Docling conversion path (both of which only existed in the old `ai` ns).
// It parses PDF/scans/images → Markdown over one simple endpoint (POST /convert → { markdown }).
const INDRA_URL = process.env.INDRA_URL || '';
const USE_DOCLING = String(process.env.INGEST_USE_DOCLING ?? 'true').toLowerCase() !== 'false';
const CONVERT_TIMEOUT_MS = Number(process.env.INGEST_CONVERT_TIMEOUT_MS || 120000);

export function isIndraEnabled() {
  return INDRA_URL.length > 0;
}

export function isDoclingEnabled() {
  // The service-conversion path is "on" when either the (legacy) Docling flag is set OR Indra is wired.
  return USE_DOCLING || isIndraEnabled();
}

/**
 * Convert a document (PDF/scan/image) to Markdown via the Indra OCR proxy.
 * Single endpoint: POST /convert (multipart `file`) → { markdown, pages, chars }.
 * In-perimeter (no document leaves the host) and the preferred path when INDRA_URL is set.
 */
export async function convertViaIndra(buffer: Buffer, fileName: string) {
  const form = new FormData();
  form.append('file', new Blob([buffer as unknown as BlobPart]), fileName || 'document');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONVERT_TIMEOUT_MS);
  try {
    const res = await convBreaker('indra').execute(
      () => fetch(`${INDRA_URL}/convert`, { method: 'POST', body: form, signal: controller.signal }),
      'doc-convert:indra'
    );
    if (!res.ok) throw new Error(`indra convert HTTP ${res.status}`);
    const json = await res.json();
    const md = json?.markdown;
    return typeof md === 'string' ? md : '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST a file buffer to a Docling-compatible /v1/convert/file endpoint and
 * return the extracted Markdown (`document.md_content`), or '' if none.
 *
 * @param {string} baseUrl   service base URL
 * @param {Buffer} buffer    raw file bytes
 * @param {string} fileName  original filename (drives server-side type routing)
 * @param {string} field     multipart field name ('file' for the proxy, 'files' for docling)
 */
async function postConvert(baseUrl: string, buffer: Buffer, fileName: string, field: string) {
  const form = new FormData();
  form.append(field, new Blob([buffer as unknown as BlobPart]), fileName || 'document');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONVERT_TIMEOUT_MS);
  try {
    const res = await convBreaker(baseUrl).execute(
      () => fetch(`${baseUrl}/v1/convert/file`, { method: 'POST', body: form, signal: controller.signal }),
      'doc-convert:markitdown'
    );
    if (!res.ok) {
      throw new Error(`convert HTTP ${res.status}`);
    }
    const json = await res.json();
    const md = json?.document?.md_content;
    return typeof md === 'string' ? md : '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Convert via markitdown-proxy. Images are OCR'd (proxied to Docling); PDF/Office
 * are converted with MarkItDown/PyMuPDF (fast, low memory).
 */
export async function convertToMarkdown(buffer: Buffer, fileName: string) {
  if (isIndraEnabled()) return convertViaIndra(buffer, fileName);
  return postConvert(MARKITDOWN_URL, buffer, fileName, 'file');
}

/**
 * Convert via docling-serve directly (full layout + OCR). Used as the OCR
 * fallback for scanned / image-only PDFs. Docling's endpoint expects the
 * multipart field name `files`.
 */
export async function convertViaDocling(buffer: Buffer, fileName: string) {
  if (isIndraEnabled()) return convertViaIndra(buffer, fileName);
  return postConvert(DOCLING_URL, buffer, fileName, 'files');
}

/**
 * Convert via docling-serve requesting BOTH markdown and the embedded figure
 * images (RTV-14 Phase 2). docling detects pictures (charts/diagrams) and, with
 * image_export_mode=embedded, returns each as a base64 data-URI plus its bounding
 * box — the input for gated VLM captioning.
 *
 * @returns {Promise<{ markdown: string, figures: Array<{dataUrl:string,width:number,height:number,bytes:number}> }>}
 */
type DoclingFigure = { dataUrl: string; width: number; height: number; bytes: number };

/** The data-URI of a docling picture, or '' if it's not an embedded image. */
function pictureDataUri(p: any): string {
  const uri = p?.image?.uri || p?.image?.url || '';
  return typeof uri === 'string' ? uri : '';
}

/** Numeric bbox value or 0. */
function bboxNum(v: unknown): number {
  return (v as number) ?? 0;
}

/** Bounding-box width/height for a docling picture (0 when the bbox is absent). */
function pictureDimensions(p: any): { width: number; height: number } {
  const bbox = p?.prov?.[0]?.bbox || p?.bbox || {};
  return {
    width: Math.abs(bboxNum(bbox.r) - bboxNum(bbox.l)),
    height: Math.abs(bboxNum(bbox.t) - bboxNum(bbox.b)),
  };
}

/**
 * Extract embedded figure data-URIs (+ bounding-box dimensions) from docling's
 * JSON `pictures` array. Non-data-image entries are skipped.
 */
function extractDoclingFigures(pics: any[]): DoclingFigure[] {
  const figures: DoclingFigure[] = [];
  for (const p of pics) {
    const uri = pictureDataUri(p);
    if (!uri.startsWith('data:image')) continue;
    const { width, height } = pictureDimensions(p);
    figures.push({ dataUrl: uri, width, height, bytes: uri.length });
  }
  return figures;
}

export async function convertWithFigures(buffer: Buffer, fileName: string) {
  const form = new FormData();
  form.append('files', new Blob([buffer as unknown as BlobPart]), fileName || 'document');
  form.append('to_formats', 'md');
  form.append('to_formats', 'json');
  form.append('image_export_mode', 'embedded');
  form.append('do_ocr', 'true');
  form.append('do_table_structure', 'true');
  form.append('images_scale', '2');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONVERT_TIMEOUT_MS);
  try {
    const res = await convBreaker(DOCLING_URL).execute(
      () => fetch(`${DOCLING_URL}/v1/convert/file`, { method: 'POST', body: form, signal: controller.signal }),
      'doc-convert:docling'
    );
    if (!res.ok) throw new Error(`docling convert HTTP ${res.status}`);
    const json = await res.json();
    const doc = json?.document || {};
    const markdown = typeof doc.md_content === 'string' ? doc.md_content : '';
    const figures = extractDoclingFigures(doc.json_content?.pictures || []);
    return { markdown, figures };
  } finally {
    clearTimeout(timer);
  }
}

logger.info('Document conversion configured', {
  service: 'document-conversion',
  indraEnabled: isIndraEnabled(),
  indraUrl: INDRA_URL || null,
  useDocling: USE_DOCLING,
  markitdownUrl: MARKITDOWN_URL,
  doclingUrl: DOCLING_URL,
});
