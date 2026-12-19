CREATE TABLE "account_deletion_objects" (
	"storage_key" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erased_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "account_deletions" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scrubbed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "account_deletion_objects" ADD CONSTRAINT "account_deletion_objects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_deletions" ADD CONSTRAINT "account_deletions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_deletion_objects_due_idx" ON "account_deletion_objects" USING btree ("next_check_at");
--> statement-breakpoint
CREATE FUNCTION guard_deleted_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='active' AND EXISTS(SELECT 1 FROM account_deletions WHERE user_id=OLD.id) THEN
  RAISE EXCEPTION 'Deleted accounts cannot be reactivated' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER users_deletion_guard BEFORE UPDATE OF status ON users FOR EACH ROW EXECUTE FUNCTION guard_deleted_account();
--> statement-breakpoint
CREATE FUNCTION guard_account_deletion_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'Account deletion receipts are permanent' USING ERRCODE='check_violation';
 END IF;
 IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
 OR (OLD.scrubbed_at IS NOT NULL AND NEW.scrubbed_at IS DISTINCT FROM OLD.scrubbed_at) THEN
  RAISE EXCEPTION 'Account deletion identity is immutable' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER account_deletions_receipt_guard BEFORE UPDATE OR DELETE ON account_deletions FOR EACH ROW EXECUTE FUNCTION guard_account_deletion_receipt();

--> statement-breakpoint
CREATE FUNCTION disable_account_for_deletion(subject uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.account_deletions WHERE user_id=subject) THEN
  RAISE EXCEPTION 'Deletion receipt required' USING ERRCODE='check_violation';
 END IF;
 UPDATE public.users SET status='disabled' WHERE id=subject AND status='active';
END $$;
REVOKE ALL ON FUNCTION disable_account_for_deletion(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION anonymize_account_for_deletion(subject uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.account_deletions WHERE user_id=subject) THEN
  RAISE EXCEPTION 'Deletion receipt required' USING ERRCODE='check_violation';
 END IF;
 UPDATE public.users SET status='anonymized' WHERE id=subject AND status<>'active';
END $$;
REVOKE ALL ON FUNCTION anonymize_account_for_deletion(uuid) FROM PUBLIC;
