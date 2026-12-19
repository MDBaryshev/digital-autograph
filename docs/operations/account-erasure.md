# Account erasure and recovery

## Deployment and verification

Apply migration `0030_account_deletion`, then the reviewed runtime ACL script,
then the matching API/worker images. Mixed old writers are not supported. Use
synthetic accounts for acceptance. Verify Settings -> Delete account, revocation
of every session, hidden creator/Wall/share/media, released cube place, worker
scrubbing and actual original/cleaned object deletion. Test object-storage outage
and recovery; preserve immutable payment and legal records.

Monitor `ACCOUNT_ERASURE_FAILED` and the following aggregate backlog using an
authorized read-only connection. Do not copy emails, tokens or storage keys into
chat or monitoring labels.

```sql
SELECT count(*) AS pending_accounts, min(requested_at) AS oldest_request
FROM account_deletions WHERE scrubbed_at IS NULL;
SELECT count(*) AS objects_without_confirmed_delete
FROM account_deletion_objects WHERE erased_at IS NULL;
```

Successful object rows are intentionally retained and rechecked. They are not a
stuck backlog. Do not truncate the queues or reactivate users to clear alerts.
The adapter deletes the current object key. If the production bucket enables
versioning, object retention/lock, replication or provider backups, separately
verify erasure of noncurrent versions and copies. `erased_at` is evidence of a
successful current-key delete, not certification that every provider copy is gone.
If the worker is stopped, requests still revoke access, but physical erasure waits.
No pending-payment state authorizes deletion of an Order or earning. Resolve late
successful payments through the existing compensation procedure.

## Maintain a current external deletion registry

Using approved credentials through the process environment, export to a new file
inside an approved private directory. The tool creates a mode-0600 file and will
not overwrite an existing file or log subject IDs.

```sh
pnpm privacy:receipts export /private/recovery/deletions-current.json
```

Move/copy the file only through the operator's approved protected channel to
private off-VM storage. Automate exports at the accepted recovery interval and
verify freshness. Keep the latest registry when restoring an older database.
The application does not itself provision that storage or schedule its transfer.
Loss of every newer deletion receipt cannot be repaired from an older backup.

## Restore before reopening services

1. Keep public API/Web ingress, notification delivery and AI stopped. Restore the
   backup in an isolated environment, apply all reviewed migrations and ACLs.
2. Obtain the latest trusted external registry. Keep it private; do not generate
   a replacement from the old database and assume it is complete.
3. Check the plan against the recovery inventory:

   ```sh
   pnpm privacy:receipts replay /private/recovery/deletions-current.json
   ```

4. Apply to the offline recovery database with the approved recovery role:

   ```sh
   pnpm privacy:receipts replay /private/recovery/deletions-current.json --apply
   ```

5. Start only the matching worker. Verify account scrubbing, object deletion and
   failed-login/public-media checks for restored deleted subjects. Retain the
   external registry; repeated replay is idempotent. Inspect counts before
   enabling public ingress. Continue payment reconciliation under its existing
   safeguards.

The operator must separately document retention/rotation of backups, support
mail, provider copies, logs and evidence, legal holds and proof of erasure. This
runbook and a `scrubbed_at` timestamp do not certify legal compliance or removal
of every external copy.
