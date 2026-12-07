ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_service_type_check";--> statement-breakpoint
ALTER TABLE "ict_services" DROP CONSTRAINT "ict_services_service_type_check";--> statement-breakpoint
-- Map the legacy 5-bucket values to the EBA taxonomy labels before re-adding the CHECK.
UPDATE "workspaces" SET "service_type" = CASE "service_type"
  WHEN 'cloud' THEN 'Cloud services: IaaS'
  WHEN 'software' THEN 'Software licensing (excl. SaaS)'
  WHEN 'data' THEN 'Provision of data'
  WHEN 'network' THEN 'Network infrastructure'
  WHEN 'other' THEN 'Other'
  ELSE "service_type" END
WHERE "service_type" IN ('cloud', 'software', 'data', 'network', 'other');--> statement-breakpoint
UPDATE "ict_services" SET "service_type" = CASE "service_type"
  WHEN 'cloud' THEN 'Cloud services: IaaS'
  WHEN 'software' THEN 'Software licensing (excl. SaaS)'
  WHEN 'data' THEN 'Provision of data'
  WHEN 'network' THEN 'Network infrastructure'
  WHEN 'other' THEN 'Other'
  ELSE "service_type" END
WHERE "service_type" IN ('cloud', 'software', 'data', 'network', 'other');--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_service_type_check" CHECK ("workspaces"."service_type" is null or "workspaces"."service_type" in ('ICT project management', 'ICT development', 'ICT help desk and first-level support', 'ICT security management services', 'Provision of data', 'Data analysis', 'ICT facilities hosting (incl. data centre services)', 'Computation', 'Non-cloud data storage', 'Telecommunications carrier', 'Network infrastructure', 'Hardware and physical devices', 'Software licensing (excl. SaaS)', 'ICT operation management (incl. SaaS)', 'ICT consulting', 'ICT risk management', 'Cloud services: IaaS', 'Cloud services: PaaS', 'Cloud services: SaaS', 'Other'));--> statement-breakpoint
ALTER TABLE "ict_services" ADD CONSTRAINT "ict_services_service_type_check" CHECK ("ict_services"."service_type" is null or "ict_services"."service_type" in ('ICT project management', 'ICT development', 'ICT help desk and first-level support', 'ICT security management services', 'Provision of data', 'Data analysis', 'ICT facilities hosting (incl. data centre services)', 'Computation', 'Non-cloud data storage', 'Telecommunications carrier', 'Network infrastructure', 'Hardware and physical devices', 'Software licensing (excl. SaaS)', 'ICT operation management (incl. SaaS)', 'ICT consulting', 'ICT risk management', 'Cloud services: IaaS', 'Cloud services: PaaS', 'Cloud services: SaaS', 'Other'));