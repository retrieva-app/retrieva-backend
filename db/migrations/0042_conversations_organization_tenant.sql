ALTER TABLE "conversations" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Phase 1b backfill: the conversation tenant key moves workspace -> organization. For every
-- existing conversation pinned to a workspace, derive its organization from that workspace
-- (workspaces.organization_id). Legacy workspace-less rows stay NULL (no org to attribute
-- them to); they remain reachable only via the explicit unscoped service paths.
UPDATE "conversations"
SET "organization_id" = (
  SELECT "w"."organization_id"
  FROM "workspaces" "w"
  WHERE "w"."id" = "conversations"."workspace_id"
)
WHERE "workspace_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "conversations_org_user_updated_idx" ON "conversations" USING btree ("organization_id","user_id","updated_at" DESC NULLS LAST);
