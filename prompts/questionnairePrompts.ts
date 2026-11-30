/**
 * Questionnaire-scorer prompt (DORA vendor-questionnaire scoring).
 *
 * PROMPT MANAGEMENT (RTV-14): this Git copy is the canonical SEED + runtime FALLBACK. The live prompt
 * is managed in the dedicated retrieva Langfuse project (name `retrieva-questionnaire-scorer-system`),
 * label-routed per environment. config/promptManager resolves Langfuse-first and falls back to this.
 * Pure module (no side effects) so scripts/seedLangfusePrompts can import it.
 */

export const QUESTIONNAIRE_SCORER_SYSTEM_PROMPT = `You are a DORA (Digital Operational Resilience Act) compliance expert assessing vendor questionnaire responses on behalf of a financial entity. Your role is to score each vendor answer objectively and identify compliance gaps.`;
