/**
 * Live DORA-workflow context for the copilot (RTV — DORA-workflow grounding).
 *
 * The copilot already answers from DORA regulation text + uploaded vendor documents. This module adds
 * a COMPACT, authoritative snapshot of the organisation's OWN register state — arrangement counts,
 * audit-readiness (overdue reassessments, evidence freshness, register coverage, upcoming deadlines) and
 * concentration risk — so it can answer "how many critical vendors do we have?", "what's overdue?",
 * "which providers are concentration risks?" with live figures instead of only regulation theory.
 *
 * These are STRUCTURED FACTS, not retrieved documents: they carry no [Source N] citation and are built
 * deterministically from the same read-models the Audit-Readiness dashboard + Concentration views use
 * (`buildDashboard`, `analyzeOrganization`). Both are ENTITY-SCOPED via the request's `setEntityContext`
 * AsyncLocalStorage (the chat routes mount it), so a legal-entity-scoped user only ever sees their own
 * entity's figures — the same isolation the org-wide retrieval scope enforces.
 *
 * Hardening: fully best-effort. Any failure (or an org with no arrangements yet) yields an EMPTY string
 * so the copilot degrades to regulation + document grounding — it never breaks a chat turn.
 */
import { buildDashboard as defaultBuildDashboard } from '../reportability/auditReadinessService.js';
import { analyzeOrganization as defaultAnalyzeOrganization } from '../concentrationService.js';
import defaultLogger from '../../config/logger.js';

export interface WorkflowContextDeps {
  buildDashboard?: typeof defaultBuildDashboard;
  analyzeOrganization?: typeof defaultAnalyzeOrganization;
  logger?: { warn: (msg: string, meta?: any) => void };
}

const MAX_TOP_PROVIDERS = 3;

/** Nullish-safe number read — keeps the line builders branch-light (no inline `?? 0` everywhere). */
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** One line summarising the register inventory (RT.02.01 backbone). */
function inventoryLine(dash: any): string {
  const t = dash.totals || {};
  return `Register: ${n(t.arrangements)} ICT third-party arrangement(s) (${n(t.active)} active).`;
}

/** One line on audit readiness — overdue reassessments, evidence freshness, register coverage. */
function readinessLine(dash: any): string {
  const od = dash.overdueReassessments || {};
  const fr = dash.freshness || {};
  const cov = dash.coverage || {};
  return (
    `Audit readiness: ${n(od.total)} overdue reassessment(s) (${n(od.cif)} critical/important); ` +
    `evidence freshness — ${n(fr.fresh)} fresh, ${n(fr.aging)} aging, ${n(fr.stale)} stale, ` +
    `${n(fr.neverAssessed)} never assessed; register coverage ${n(cov.percent)}% ` +
    `(${n(cov.withGaps)} arrangement(s) with open data-quality gaps).`
  );
}

/** One line on upcoming deadlines within the dashboard's lead window. */
function deadlinesLine(dash: any): string {
  const dl = dash.upcomingDeadlines || {};
  const window = n(dl.windowDays) || 30;
  return (
    `Upcoming (next ${window}d): ${n(dl.contractsExpired)} contract(s) expired, ` +
    `${n(dl.contractsExpiringSoon)} expiring soon, ${n(dl.reassessmentsDueSoon)} reassessment(s) due.`
  );
}

/** One line on concentration risk — SPOFs, shared substrate, and the most-concentrated providers. */
function concentrationLine(conc: any): string | null {
  if (!conc) return null;
  const spof = (conc.singlePointsOfFailure || []).length;
  const shared = (conc.sharedSubstrate || []).length;
  const top = (conc.providerConcentration || [])
    .slice(0, MAX_TOP_PROVIDERS)
    .map((p: any) => `${p.name} (supports ${n(p.supportedFunctions)} critical/important function(s))`)
    .join(', ');
  const base = `Concentration: ${spof} single point(s) of failure, ${shared} shared-substrate dependency(ies).`;
  return top ? `${base} Most-concentrated providers: ${top}.` : base;
}

/** The arrangement count — the backbone; 0 means "fresh org, nothing to ground on". */
function arrangementCount(dash: any): number {
  return n((dash.totals || {}).arrangements);
}

/** Assemble the bounded facts block from the (fulfilled) dashboard + optional concentration summary.
 *  Returned as the pageContent of a synthetic numbered SOURCE (see `SOURCE_TITLE`), so the copilot
 *  cites it, and the LLM judge + citation/confidence guards treat it exactly like any other source. */
function formatWorkflowBlock(dash: any, conc: any): string {
  const lines = [
    inventoryLine(dash),
    readinessLine(dash),
    deadlinesLine(dash),
    concentrationLine(conc),
  ].filter(Boolean);
  const asOf = dash.generatedAt || new Date().toISOString();
  return (
    `As of ${asOf}, this organisation's live DORA register of information shows:\n` +
    `${lines.join('\n')}`
  );
}

/** Title of the synthetic source the register facts are surfaced as (shown in the UI source list). */
export const WORKFLOW_SOURCE_TITLE = 'Organisation register of information (live data)';

function resolveDeps(deps: WorkflowContextDeps) {
  return {
    buildDashboard: deps.buildDashboard || defaultBuildDashboard,
    analyzeOrganization: deps.analyzeOrganization || defaultAnalyzeOrganization,
    logger: deps.logger || defaultLogger,
  };
}

/**
 * Build the compact live-workflow context block for the copilot. Returns '' when there is no
 * organisation, no arrangements yet, or on any error (best-effort — never throws).
 */
export async function buildWorkflowContext(
  { organizationId }: { organizationId?: string | null },
  deps: WorkflowContextDeps = {}
): Promise<string> {
  if (!organizationId) return '';
  const { buildDashboard, analyzeOrganization, logger } = resolveDeps(deps);

  try {
    const [dashRes, concRes] = await Promise.allSettled([
      buildDashboard(String(organizationId)),
      analyzeOrganization(String(organizationId)),
    ]);

    // The register inventory is the backbone — without it there's nothing meaningful to add.
    if (dashRes.status !== 'fulfilled') {
      logger.warn('Workflow context: dashboard failed — skipping live register block', {
        service: 'rag-workflow-context',
        organizationId,
        error: (dashRes as PromiseRejectedResult).reason?.message,
      });
      return '';
    }
    const dash = dashRes.value as any;
    if (arrangementCount(dash) === 0) return ''; // fresh org — no register yet

    const conc = concRes.status === 'fulfilled' ? (concRes.value as any) : null;
    return formatWorkflowBlock(dash, conc);
  } catch (error: any) {
    logger.warn('Workflow context build failed — continuing without the live register block', {
      service: 'rag-workflow-context',
      organizationId,
      error: error?.message,
    });
    return '';
  }
}
