ALTER TABLE "evaluation_candidates" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "evaluations" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE IF EXISTS "evaluation_candidates" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "evaluations" CASCADE;--> statement-breakpoint
-- The FK above is already removed by the CASCADE; IF EXISTS keeps this idempotent (the generated
-- DROP CONSTRAINT would otherwise error on the now-gone constraint and abort the migration at boot).
ALTER TABLE "cmdb_asset_refs" DROP CONSTRAINT IF EXISTS "cmdb_asset_refs_evaluation_id_evaluations_id_fk";
--> statement-breakpoint
DROP INDEX IF EXISTS "cmdb_asset_refs_evaluation_idx";--> statement-breakpoint
ALTER TABLE "cmdb_asset_refs" DROP COLUMN IF EXISTS "evaluation_id";
