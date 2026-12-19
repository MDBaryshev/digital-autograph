# Account deletion

`POST /me/deletion` accepts only `{ "confirmed": true }` from the authenticated
owner with a trusted Origin. It does not depend on first-use acceptance: refusing
new terms must not prevent deletion. A committed request returns 202 and clears
the session cookie. It reports admission to erasure, not completion of physical
deletion. After a response loss the old session may already be revoked; the UI
does not interpret a 401 or network error as proof of success.

## Immediate transaction

The account lifecycle advisory lock serializes Wall creation/lifecycle changes
with deletion. Lock order is owned Wall -> cube singleton -> existing deletion
receipt -> user. This preserves the financial Wall-before-user order. No Slot,
Reservation, Order, Payment, earning or immutable acceptance record is modified.

The transaction records the first request time, disables the account, archives
its Wall, revokes all sessions and owned share links, withdraws cube publication
and disables notifications. Public creator/Wall/media/share readers also check
owner status. Existing placements and their history remain financial evidence;
deleting a signer does not silently transfer or free a paid Wall position.
Cube places are released. Other users' accounts and files are unaffected.

Pending payments continue through the existing verified recovery path. A deleted
buyer or archived Wall cannot receive a new takeover. A late successful payment
enters compensation review. A fulfillment committed before deletion remains a
historical financial fact. Integration tests race both buyer and Wall-owner
deletion against provider recovery.

## Worker erasure

Each worker iteration handles at most one unscrubbed account and one due object.
It fences active image-processing jobs, records original/derivative/artifact keys
in `account_deletion_objects`, and removes credentials, social identities,
sessions, administrative roles, profile/appearance, design/template content and
subscriptions. Notification contact/detail and generation results are cleared.
The old account ID becomes a permanent non-login tombstone (`anonymized` is the
existing technical enum, not a claim that every retained ID is anonymous).

Approved asset metadata, moderation decisions, legal evidence and financial
records retain their immutable identities. Their image bytes are deleted through
the object queue without weakening the approval/financial immutability triggers.
No complete legal retention schedule is invented by this implementation.

Object deletion uses the existing bounded storage lease, commits the claim before
S3 I/O and records success afterward. Failed/uncertain operations can retry after
one minute. Successful keys remain queued for hourly re-deletion: an old timed-out
PUT or restored object must not recreate content permanently. The worker must
remain running. Already issued private preview URLs have their existing short
expiry and may work until file erasure; in-flight responses cannot be recalled.

Database triggers prohibit reactivating a deletion receipt's user or changing
the receipt identity/first timestamp. Runtime roles cannot remove receipts.
API/worker retain no general status-update permission. Two narrowly granted
definer functions can only disable a receipted account or anonymize an already
inactive receipted account. Their table references are schema-qualified, their
search path is fixed, PUBLIC execution is revoked and deployment preflight
validates their exact signatures/settings. The worker can clear generation
results but cannot read their private result column.
Re-registration can create a fresh account, never restore the deleted account.

## Backup restoration

See [the erasure runbook](../operations/account-erasure.md). A registry living
only inside a restored old database is insufficient. Export the latest receipts
to approved private off-VM storage and replay them before public services reopen.
The supplied replay tool defaults to a read-only plan. Its manifest contains
internal subject IDs, must be protected as personal data, and is never committed
to Git. Replay records restoration processing time if a receipt was absent from
the old backup; the external original registry remains the evidence of deletion.

The code does not configure off-VM replication, backup rotation or third-party
erasure. Those must be accepted by the operator before real users are admitted.
