/* eslint-disable no-console -- bootstrap file: runs via --import before the logger exists, so console
   is the only diagnostic channel available this early. */
/**
 * OpenTelemetry instrumentation — must be loaded before any other module.
 *
 * Backend (Node.js ESM): loaded via --import flag in npm scripts / Dockerfile CMD
 * so it executes before the application module graph is evaluated (otherwise the
 * auto-instrumentations cannot patch http/express/pg/ioredis).
 *
 * Only active when OTEL_EXPORTER_OTLP_ENDPOINT is set — i.e. the shared-infra dev
 * stack (docker-compose.shared.yml points it at http://otel-collector:4318, which
 * forwards to Grafana Cloud). In the standalone "jury" mode the var is unset, so
 * this is a silent no-op and adds no overhead.
 *
 * Reads the standard OTel env vars (no hardcoding):
 *   OTEL_EXPORTER_OTLP_ENDPOINT   — collector base URL (exporter appends /v1/traces)
 *   OTEL_SERVICE_NAME             — e.g. retrieva-backend
 *   OTEL_RESOURCE_ATTRIBUTES      — e.g. project=retrieva,deployment.environment=local
 *
 * Note: Sentry (instrument.js) is prod-only (NODE_ENV==='production' && SENTRY_DSN);
 * OTel is dev-only (gated on the OTLP endpoint) — so the two auto-instrumentors are
 * not both active in the same run, avoiding double-patching of pg/redis/http.
 *
 * Uses dynamic import with try/catch so a native-module/platform failure is caught
 * gracefully instead of crashing the process (same pattern as instrument.js).
 */
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  try {
    const { NodeSDK } = await import('@opentelemetry/sdk-node');
    const { getNodeAutoInstrumentations } =
      await import('@opentelemetry/auto-instrumentations-node');
    const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http');

    const sdk = new NodeSDK({
      // Reads OTEL_EXPORTER_OTLP_ENDPOINT and appends /v1/traces (http/protobuf).
      traceExporter: new OTLPTraceExporter(),
      instrumentations: [
        getNodeAutoInstrumentations({
          // fs spans are extremely noisy and burn the free-tier quota.
          '@opentelemetry/instrumentation-fs': { enabled: false },
        }),
      ],
    });

    sdk.start();
    console.log(
      `[otel] tracing on → ${process.env.OTEL_EXPORTER_OTLP_ENDPOINT} ` +
        `(service=${process.env.OTEL_SERVICE_NAME || 'unknown'})`
    );

    // Flush spans on shutdown so in-flight traces are not lost.
    const shutdown = () =>
      sdk
        .shutdown()
        .catch((err) => console.warn('[otel] shutdown error:', err?.message))
        .finally(() => process.exit(0));
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (err) {
    // OTel failed to load — app continues without tracing.
    console.warn('[otel] instrumentation unavailable:', err.message);
  }
}
