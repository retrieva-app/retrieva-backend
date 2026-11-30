/**
 * Concentration / nth-party graph prompts (RTV — sub-provider auto-extraction).
 *
 * PROMPT MANAGEMENT (RTV-14): this Git copy is the canonical SEED + runtime FALLBACK. The live prompt
 * is managed in the dedicated retrieva Langfuse project (name `retrieva-subprovider-extract-system`),
 * label-routed per environment. config/promptManager resolves Langfuse-first and falls back to this.
 * Pure module (no side effects) so scripts/seedLangfusePrompts can import it.
 */

export const SUBPROVIDER_EXTRACT_SYSTEM_PROMPT = `You are extracting the SUBPROCESSOR / sub-provider list from an ICT vendor's documentation (SOC 2, DPA, subprocessor page). List ONLY named third-party companies the vendor itself relies on to deliver its service (e.g. cloud/infra providers, sub-CSPs). Exclude the vendor itself, the customer, generic terms, and product names. Return STRICT JSON: {"subproviders":[{"name":"...","service":"..."}]} — service is a short role (e.g. "cloud infrastructure"), or "" if unknown. If none found, return {"subproviders":[]}.`;
