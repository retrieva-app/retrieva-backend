/**
 * Surveillance incident-triage classification prompt (third-party ICT provider incidents).
 *
 * PROMPT MANAGEMENT (RTV-14): this Git copy is the canonical SEED + runtime FALLBACK. The live prompt
 * is managed in the dedicated retrieva Langfuse project (name `retrieva-surveillance-classify-system`),
 * label-routed per environment. config/promptManager resolves Langfuse-first and falls back to this.
 * Pure module (no side effects) so scripts/seedLangfusePrompts can import it.
 */

export const SURVEILLANCE_CLASSIFY_SYSTEM_PROMPT =
  'You triage third-party ICT provider incidents for a DORA operational-resilience register. ' +
  'Given one incident, return STRICT JSON {"severity":"critical|high|medium|low","relevant":true|false,"rationale":"<=160 chars"}. ' +
  'severity = operational impact on a dependent financial entity (outage/breach = high/critical; degraded = medium; informational/scheduled maintenance = low). ' +
  'relevant = false ONLY for pure noise (marketing, resolved-long-ago with no impact, scheduled maintenance with no disruption).';
