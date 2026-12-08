# public.reconciliation_cases

## Columns

| Name                | Type                     | Default                       | Nullable | Children | Parents                                           | Comment |
| ------------------- | ------------------------ | ----------------------------- | -------- | -------- | ------------------------------------------------- | ------- |
| arrangement_id      | uuid                     |                               | false    |          | [public.arrangements](public.arrangements.md)     |         |
| check_type          | text                     |                               | false    |          |                                                   |         |
| created_at          | timestamp with time zone | now()                         | false    |          |                                                   |         |
| decided_at          | timestamp with time zone |                               | true     |          |                                                   |         |
| decided_by          | uuid                     |                               | true     |          | [public.users](public.users.md)                   |         |
| decision_reason     | text                     |                               | true     |          |                                                   |         |
| id                  | uuid                     | gen_random_uuid()             | false    |          |                                                   |         |
| organization_id     | uuid                     |                               | false    |          | [public.organizations](public.organizations.md)   |         |
| proposed_correction | text                     | ''::text                      | false    |          |                                                   |         |
| provider_id         | uuid                     |                               | true     |          | [public.provider_nodes](public.provider_nodes.md) |         |
| reason              | text                     | ''::text                      | false    |          |                                                   |         |
| routed_role         | text                     |                               | true     |          |                                                   |         |
| severity            | text                     | 'medium'::text                | false    |          |                                                   |         |
| sources             | jsonb                    | '[]'::jsonb                   | false    |          |                                                   |         |
| status              | reconciliation_status    | 'open'::reconciliation_status | false    |          |                                                   |         |
| updated_at          | timestamp with time zone | now()                         | false    |          |                                                   |         |

## Constraints

| Name                                                     | Type        | Definition                                                                   |
| -------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------- |
| reconciliation_cases_arrangement_id_arrangements_id_fk   | FOREIGN KEY | FOREIGN KEY (arrangement_id) REFERENCES arrangements(id) ON DELETE CASCADE   |
| reconciliation_cases_decided_by_users_id_fk              | FOREIGN KEY | FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL             |
| reconciliation_cases_organization_id_organizations_id_fk | FOREIGN KEY | FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE |
| reconciliation_cases_pkey                                | PRIMARY KEY | PRIMARY KEY (id)                                                             |
| reconciliation_cases_provider_id_provider_nodes_id_fk    | FOREIGN KEY | FOREIGN KEY (provider_id) REFERENCES provider_nodes(id) ON DELETE SET NULL   |

## Indexes

| Name                                 | Definition                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| reconciliation_cases_arrangement_idx | CREATE INDEX reconciliation_cases_arrangement_idx ON public.reconciliation_cases USING btree (arrangement_id)                               |
| reconciliation_cases_dedup_idx       | CREATE UNIQUE INDEX reconciliation_cases_dedup_idx ON public.reconciliation_cases USING btree (organization_id, arrangement_id, check_type) |
| reconciliation_cases_org_status_idx  | CREATE INDEX reconciliation_cases_org_status_idx ON public.reconciliation_cases USING btree (organization_id, status)                       |
| reconciliation_cases_pkey            | CREATE UNIQUE INDEX reconciliation_cases_pkey ON public.reconciliation_cases USING btree (id)                                               |

## Relations

```mermaid
erDiagram

"public.reconciliation_cases" }o--|| "public.arrangements" : "FOREIGN KEY (arrangement_id) REFERENCES arrangements(id) ON DELETE CASCADE"
"public.reconciliation_cases" }o--o| "public.users" : "FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL"
"public.reconciliation_cases" }o--|| "public.organizations" : "FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE"
"public.reconciliation_cases" }o--o| "public.provider_nodes" : "FOREIGN KEY (provider_id) REFERENCES provider_nodes(id) ON DELETE SET NULL"

"public.reconciliation_cases" {
  uuid arrangement_id FK
  text check_type
  timestamp_with_time_zone created_at
  timestamp_with_time_zone decided_at
  uuid decided_by FK
  text decision_reason
  uuid id
  uuid organization_id FK
  text proposed_correction
  uuid provider_id FK
  text reason
  text routed_role
  text severity
  jsonb sources
  reconciliation_status status
  timestamp_with_time_zone updated_at
}
"public.arrangements" {
  arrangement_type arrangement_type
  uuid business_function_id FK
  text business_purpose
  date contract_end_date
  text contract_reference
  date contract_start_date
  timestamp_with_time_zone created_at
  uuid created_by FK
  tier criticality
  jsonb data_classes
  text data_residency
  dependency_level dependency
  exit_difficulty exit_difficulty
  numeric_14_2_ expected_cost
  text expected_cost_currency
  text governing_law_country
  uuid ict_service_id FK
  uuid id
  uuid legal_entity_id FK
  arrangement_lifecycle lifecycle_status
  uuid master_arrangement_id FK
  numeric_6_0_ notice_period_days
  uuid organization_id FK
  uuid provider_id FK
  numeric_6_0_ provider_notice_period_days
  uuid requested_by FK
  date requested_start_date
  timestamp_with_time_zone updated_at
}
"public.users" {
  timestamp_with_time_zone created_at
  text email
  timestamp_with_time_zone email_verification_expires
  timestamp_with_time_zone email_verification_last_sent_at
  text email_verification_token
  text external_client_id
  uuid id
  boolean is_active
  boolean is_email_verified
  timestamp_with_time_zone last_login
  timestamp_with_time_zone lock_until
  integer login_attempts
  boolean mfa_enabled
  jsonb mfa_recovery_codes
  text mfa_secret
  text name
  jsonb notification_preferences
  jsonb onboarding_checklist
  boolean onboarding_completed
  uuid organization_id FK
  text password
  timestamp_with_time_zone password_reset_expires
  text password_reset_token
  boolean platform_admin
  principal_type principal_type
  jsonb refresh_tokens
  user_role role
  timestamp_with_time_zone updated_at
}
"public.organizations" {
  text country
  timestamp_with_time_zone created_at
  uuid id
  text industry
  text name
  uuid owner_id FK
  text plan
  org_plan_status plan_status
  text stripe_customer_id
  text stripe_subscription_id
  timestamp_with_time_zone trial_ends_at
  timestamp_with_time_zone updated_at
}
"public.provider_nodes" {
  text canonical_name
  text country
  timestamp_with_time_zone created_at
  text display_name
  uuid id
  provider_node_kind kind
  uuid legal_entity_id FK
  text lei
  uuid organization_id FK
  text provider_type
  tier tier
  timestamp_with_time_zone updated_at
  uuid workspace_id FK
}
```

---

> Generated by [tbls](https://github.com/k1LoW/tbls)
