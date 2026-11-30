/**
 * RAG quality prompts — the LLM-as-judge evaluator + the LLM cross-encoder reranker SYSTEM messages.
 *
 * PROMPT MANAGEMENT (RTV-14): these Git copies are the canonical SEEDS + runtime FALLBACKS. The live
 * prompts are managed in the dedicated retrieva Langfuse project (names `retrieva-rag-llm-judge-system`,
 * `retrieva-cross-encoder-rerank-system`), label-routed per environment. config/promptManager resolves
 * Langfuse-first and falls back to these.
 *
 * NOTE: only the SYSTEM text is managed here. The message *structure* (the `{query}`/`{document}` and
 * `{question}`/`{sources}`/`{answer}` user-message variables) stays in code at the call site, which
 * rebuilds the LangChain ChatPromptTemplate from the resolved system text as a literal SystemMessage
 * (no re-templating) — so JSON braces in the system text are never misparsed. These constants therefore
 * hold the REAL system text with single braces (the `{{…}}` that appears in a LangChain template string
 * is only an escape that renders to a literal `{…}`).
 *
 * Pure module (no side effects) so scripts/seedLangfusePrompts can import it.
 */

export const RAG_LLM_JUDGE_SYSTEM_PROMPT = `You are an expert evaluator for a RAG (Retrieval-Augmented Generation) system.
Your job is to evaluate the quality of an answer given a question and the source documents used.

Evaluate the following criteria:
1. GROUNDING: Is the answer fully supported by the provided sources? Any claims not in sources = hallucination.
2. RELEVANCE: Does the answer directly address the user's question?
3. COMPLETENESS: Does the answer cover the key aspects of the question using available information?
4. CITATIONS: Are source references ([Source N]) used correctly and accurately?

Be strict about hallucinations - if any claim cannot be traced to the sources, mark hasHallucinations as true.

Respond ONLY with valid JSON in this exact format:
{
  "isGrounded": boolean,
  "isRelevant": boolean,
  "isComplete": boolean,
  "confidence": number between 0 and 1,
  "hasHallucinations": boolean,
  "issues": ["list of specific issues found"],
  "reasoning": "brief explanation of your evaluation",
  "citedSourceNumbers": [list of source numbers actually referenced in answer]
}`;

export const CROSS_ENCODER_RERANK_SYSTEM_PROMPT = `You are a relevance scoring expert. Given a query and a document, rate how relevant the document is to answering the query.

Score from 0 to 10:
- 10: Directly answers the query with specific information
- 7-9: Highly relevant, contains key information
- 4-6: Somewhat relevant, contains related context
- 1-3: Tangentially related
- 0: Not relevant at all

Respond with ONLY a JSON object: {"score": <number>, "reason": "<brief reason>"}`;
