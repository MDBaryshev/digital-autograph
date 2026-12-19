-- Applied by the operator ONLY after the reviewed migrations. No blanket future grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
\ir postgres-preflight.sql
\ir postgres-normalize.sql
GRANT USAGE ON SCHEMA public TO da_api, da_worker;
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO da_api,da_worker',current_database()); END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, da_api, da_worker;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, da_api, da_worker;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT ON users,social_identities,sessions,oauth_login_attempts,user_roles,creators,creator_profiles,
 walls,slots,placements,wall_free_claims,autographs,autograph_assets,autograph_processing_jobs,
 autograph_storage_leases,original_upload_tombstones,autograph_user_approvals,autograph_moderation_decisions,
 legal_evidence_events,age_declarations,checkout_confirmations,pricing_config_versions,platform_pricing_default,
 takeover_quotes,takeover_reservations,payment_orders,payments,payment_event_receipts,creator_earnings,
 notification_events,notification_deliveries,notification_preferences,notification_subscriptions,share_links,share_interactions TO da_api;
GRANT INSERT ON users,social_identities,sessions,oauth_login_attempts,walls,slots,placements,wall_free_claims,
 autographs,autograph_assets,autograph_processing_jobs,autograph_storage_leases,autograph_user_approvals,
 autograph_moderation_decisions,legal_evidence_events,age_declarations,checkout_confirmations,pricing_config_versions,
 platform_pricing_default,takeover_quotes,takeover_reservations,payment_orders,payments,payment_event_receipts,
 creator_earnings,notification_events,notification_subscriptions,share_links,share_interactions TO da_api;
GRANT SELECT,INSERT,UPDATE ON account_appearance TO da_api;
GRANT SELECT,INSERT ON email_credentials,email_auth_challenges,auth_rate_limits TO da_api;
GRANT UPDATE(password_hash,updated_at) ON email_credentials TO da_api;
GRANT UPDATE(consumed_at) ON email_auth_challenges TO da_api;
GRANT UPDATE(used,expires_at) ON auth_rate_limits TO da_api;
GRANT SELECT,INSERT,UPDATE ON wall_designs TO da_api;
GRANT SELECT,INSERT ON wall_design_templates TO da_api;
GRANT SELECT,INSERT ON community_cube_placements TO da_api;
GRANT UPDATE(withdrawn_at) ON community_cube_placements TO da_api;
GRANT SELECT ON community_cube_state TO da_api;
GRANT UPDATE(generation) ON community_cube_state TO da_api;
GRANT SELECT,INSERT ON ai_autograph_requests TO da_api;
GRANT UPDATE(state,result,finished_at) ON ai_autograph_requests TO da_api;
GRANT INSERT ON creators,creator_profiles TO da_api;
GRANT UPDATE(slug,display_name,updated_at) ON creator_profiles TO da_api;
GRANT INSERT(user_id) ON notification_preferences TO da_api;
GRANT UPDATE ON walls,autographs,autograph_assets,takeover_reservations,payment_orders,payments,notification_preferences TO da_api;
GRANT UPDATE(updated_at) ON users,creators TO da_api;
GRANT EXECUTE ON FUNCTION disable_account_for_deletion(uuid) TO da_api;
GRANT SELECT,INSERT ON account_deletions TO da_api;
GRANT UPDATE(user_id) ON account_deletions TO da_api;
GRANT UPDATE(revoked_at) ON sessions,share_links TO da_api;
GRANT UPDATE(consumed_at) ON oauth_login_attempts TO da_api;
-- Telegram is a private optional connection; it is never a session credential.
GRANT DELETE ON social_identities TO da_api;
GRANT DELETE ON oauth_login_attempts TO da_api;
GRANT UPDATE(position) ON slots TO da_api;
GRANT UPDATE(ended_at,end_reason) ON placements TO da_api;
GRANT UPDATE(slot) ON autograph_storage_leases TO da_api;
GRANT UPDATE(pricing_config_id,updated_at) ON platform_pricing_default TO da_api;
GRANT UPDATE(processed_at,result) ON payment_event_receipts TO da_api;
GRANT UPDATE(read_at,state) ON notification_deliveries TO da_api;
GRANT DELETE ON slots,autograph_storage_leases,notification_subscriptions TO da_api;
GRANT USAGE ON SEQUENCE legal_evidence_events_sequence_seq TO da_api;

GRANT SELECT ON users,walls,slots,placements,pricing_config_versions,autographs,autograph_assets,
 autograph_processing_jobs,autograph_processing_artifacts,autograph_storage_leases,autograph_cleanup_schedule,
 original_upload_tombstones,oauth_login_attempts,notification_events,notification_deliveries,
 notification_preferences,notification_subscriptions TO da_worker;
GRANT INSERT ON autograph_assets,autograph_processing_artifacts,autograph_storage_leases,
 original_upload_tombstones,notification_events,notification_deliveries TO da_worker;
GRANT INSERT(user_id) ON notification_preferences TO da_worker;
GRANT UPDATE ON autograph_processing_jobs,autograph_processing_artifacts,notification_deliveries TO da_worker;
GRANT UPDATE(status) ON autographs TO da_worker;
GRANT UPDATE(retired_at) ON autograph_assets TO da_worker;
GRANT UPDATE(slot) ON autograph_storage_leases TO da_worker;
GRANT UPDATE(next_source) ON autograph_cleanup_schedule TO da_worker;
GRANT UPDATE(next_check_at) ON original_upload_tombstones TO da_worker;
GRANT UPDATE(processed_at) ON notification_events TO da_worker;
-- PostgreSQL row locks require UPDATE on at least one column. These are explicit exceptions.
GRANT UPDATE(web) ON notification_preferences TO da_worker;
GRANT UPDATE(consumed_at) ON oauth_login_attempts TO da_worker;
GRANT DELETE ON autograph_assets,autograph_storage_leases,oauth_login_attempts TO da_worker;
GRANT SELECT(id,expires_at,email,user_id) ON email_auth_challenges TO da_worker;
GRANT SELECT(key_hash,expires_at) ON auth_rate_limits TO da_worker;
GRANT DELETE ON email_auth_challenges,auth_rate_limits TO da_worker;
GRANT SELECT ON account_deletions,account_deletion_objects TO da_worker;
GRANT SELECT(user_id,email) ON email_credentials TO da_worker;
GRANT SELECT(user_id) ON sessions,social_identities,user_roles,account_appearance,share_links TO da_worker;
GRANT SELECT(wall_id) ON wall_designs TO da_worker;
GRANT SELECT(author_user_id,created_by) ON wall_design_templates TO da_worker;
GRANT SELECT(creator_id) ON creator_profiles TO da_worker;
GRANT SELECT(id,owner_user_id) ON creators TO da_worker;
GRANT INSERT ON account_deletion_objects TO da_worker;
GRANT UPDATE(next_check_at,erased_at) ON account_deletion_objects TO da_worker;
GRANT UPDATE(scrubbed_at) ON account_deletions TO da_worker;
GRANT EXECUTE ON FUNCTION anonymize_account_for_deletion(uuid) TO da_worker;
GRANT UPDATE(public_alias) ON share_links TO da_worker;
GRANT UPDATE(detail) ON notification_events TO da_worker;
GRANT SELECT(user_id,kind,finished_at) ON ai_autograph_requests TO da_worker;
GRANT UPDATE(state,result,finished_at) ON ai_autograph_requests TO da_worker;
GRANT UPDATE(web,telegram,chat_id,consent_at,link_hash,link_expires_at,linked_at) ON notification_preferences TO da_worker;
GRANT DELETE ON email_credentials,email_auth_challenges,social_identities,sessions,user_roles,account_appearance,wall_designs,wall_design_templates,notification_subscriptions,creator_profiles TO da_worker;
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e' LOOP
  EXECUTE format('GRANT USAGE ON TYPE public.%I TO da_api,da_worker',item.typname);
 END LOOP;
END $$;
ALTER ROLE da_migrator NOLOGIN;
COMMIT;
