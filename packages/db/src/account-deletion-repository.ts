import type { Pool } from 'pg';
import {
  storageTransaction,
  acquireStorageLease,
  ownsStorageLease,
  fenceStorageLease,
  abandonStorageLease,
  boundedStorageWork,
} from './storage-lease';

export function createPgAccountDeletionRepository(pool: Pool) {
  return {
    async request(userId: string) {
      return storageTransaction(
        pool,
        async (db) => {
          // Serialize Wall lifecycle, then lock Wall -> cube -> receipt -> user.
          // Financial writers also acquire Walls before users.
          await db.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
            [`account-lifecycle:${userId}`],
          );
          await db.query(
            'SELECT id FROM walls WHERE owner_user_id=$1 ORDER BY id FOR UPDATE',
            [userId],
          );
          await db.query(
            'SELECT id FROM community_cube_state WHERE id=1 FOR UPDATE',
          );
          await db.query(
            'SELECT user_id FROM account_deletions WHERE user_id=$1 FOR UPDATE',
            [userId],
          );
          const user = await db.query(
            'SELECT id FROM users WHERE id=$1 FOR UPDATE',
            [userId],
          );
          if (!user.rowCount) throw Error('ACCOUNT_NOT_FOUND');
          const receipt = await db.query<{ requested_at: Date }>(
            `INSERT INTO account_deletions(user_id) VALUES($1)
           ON CONFLICT(user_id) DO UPDATE SET user_id=excluded.user_id
           RETURNING requested_at`,
            [userId],
          );
          await db.query('SELECT disable_account_for_deletion($1)', [userId]);
          await db.query(
            "UPDATE walls SET status='archived' WHERE owner_user_id=$1 AND status<>'archived'",
            [userId],
          );
          await db.query(
            'UPDATE sessions SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE user_id=$1',
            [userId],
          );
          await db.query(
            'UPDATE community_cube_placements SET withdrawn_at=coalesce(withdrawn_at,clock_timestamp()) WHERE user_id=$1',
            [userId],
          );
          await db.query(
            'UPDATE share_links SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE user_id=$1',
            [userId],
          );
          await db.query(
            'UPDATE notification_preferences SET web=false,telegram=false,chat_id=NULL,link_hash=NULL,link_expires_at=NULL WHERE user_id=$1',
            [userId],
          );
          return { requestedAt: receipt.rows[0]!.requested_at.toISOString() };
        },
        async () =>
          (
            await pool.query(
              "SELECT 1 FROM account_deletions d JOIN users u ON u.id=d.user_id WHERE d.user_id=$1 AND u.status<>'active'",
              [userId],
            )
          ).rowCount === 1,
      );
    },

    async scrubOne(): Promise<boolean> {
      return storageTransaction(pool, async (db) => {
        const selected = await db.query<{ user_id: string }>(
          `SELECT user_id FROM account_deletions WHERE scrubbed_at IS NULL
           ORDER BY requested_at,user_id LIMIT 1 FOR UPDATE SKIP LOCKED`,
        );
        const id = selected.rows[0]?.user_id;
        if (!id) return false;
        // Drain/fence job completion before enumerating every possible output key.
        // In-flight PUTs may finish later; the permanent object queue re-deletes them.
        await db.query(
          `UPDATE autograph_processing_jobs SET status='failed',lease_token=NULL,
          claimed_at=NULL,finished_at=clock_timestamp(),failure_code='ACCOUNT_DELETED'
          WHERE autograph_id IN (SELECT id FROM autographs WHERE user_id=$1) AND status IN ('queued','processing')`,
          [id],
        );
        await db.query(
          `INSERT INTO account_deletion_objects(storage_key,user_id)
          SELECT aa.storage_key,$1 FROM autograph_assets aa JOIN autographs a ON a.id=aa.autograph_id WHERE a.user_id=$1
          UNION SELECT p.storage_key,$1 FROM autograph_processing_artifacts p JOIN autograph_processing_jobs j ON j.id=p.job_id
          JOIN autographs a ON a.id=j.autograph_id WHERE a.user_id=$1
          ON CONFLICT(storage_key) DO NOTHING`,
          [id],
        );
        await db.query(
          'DELETE FROM email_auth_challenges WHERE user_id=$1 OR email IN (SELECT email FROM email_credentials WHERE user_id=$1)',
          [id],
        );
        await db.query('DELETE FROM email_credentials WHERE user_id=$1', [id]);
        await db.query('DELETE FROM social_identities WHERE user_id=$1', [id]);
        await db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
        await db.query('DELETE FROM user_roles WHERE user_id=$1', [id]);
        await db.query('DELETE FROM account_appearance WHERE user_id=$1', [id]);
        await db.query(
          'DELETE FROM wall_designs WHERE wall_id IN (SELECT id FROM walls WHERE owner_user_id=$1)',
          [id],
        );
        await db.query(
          'DELETE FROM wall_design_templates WHERE author_user_id=$1 OR created_by=$1',
          [id],
        );
        await db.query(
          'DELETE FROM creator_profiles WHERE creator_id IN (SELECT id FROM creators WHERE owner_user_id=$1)',
          [id],
        );
        await db.query(
          'UPDATE share_links SET public_alias=NULL WHERE user_id=$1',
          [id],
        );
        await db.query(
          'DELETE FROM notification_subscriptions WHERE user_id=$1',
          [id],
        );
        await db.query(
          'UPDATE notification_preferences SET web=false,telegram=false,chat_id=NULL,consent_at=NULL,link_hash=NULL,link_expires_at=NULL,linked_at=NULL WHERE user_id=$1',
          [id],
        );
        await db.query(
          'UPDATE notification_events SET detail=NULL WHERE user_id=$1',
          [id],
        );
        await db.query(
          "UPDATE ai_autograph_requests SET result=NULL,state='failed',finished_at=coalesce(finished_at,clock_timestamp()) WHERE user_id=$1 AND kind='generation'",
          [id],
        );
        // No Order, Payment, Placement, earning or immutable legal evidence changes.
        await db.query('SELECT anonymize_account_for_deletion($1)', [id]);
        await db.query(
          'UPDATE account_deletions SET scrubbed_at=clock_timestamp() WHERE user_id=$1',
          [id],
        );
        return true;
      });
    },

    async eraseOne(
      deleteObject: (key: string) => Promise<void>,
    ): Promise<boolean> {
      const claim = await storageTransaction(
        pool,
        async (db) => {
          const selected = await db.query<{ storage_key: string }>(
            `SELECT o.storage_key FROM account_deletion_objects o WHERE o.next_check_at<=clock_timestamp()
           AND NOT EXISTS(SELECT 1 FROM autograph_storage_leases l WHERE l.storage_key=o.storage_key AND l.expires_at>clock_timestamp())
           ORDER BY o.next_check_at,o.storage_key LIMIT 1 FOR UPDATE OF o SKIP LOCKED`,
          );
          const key = selected.rows[0]?.storage_key;
          if (!key) return null;
          const lease = await acquireStorageLease(db, key, 'cleanup');
          await db.query(
            "UPDATE account_deletion_objects SET next_check_at=clock_timestamp()+interval '1 minute' WHERE storage_key=$1",
            [key],
          );
          return lease;
        },
        (lease) =>
          lease ? ownsStorageLease(pool, lease) : Promise.resolve(true),
      );
      if (!claim) return false;
      try {
        await boundedStorageWork(() => deleteObject(claim.key), 15_000);
        await storageTransaction(pool, async (db) => {
          await fenceStorageLease(db, claim);
          await db.query(
            `UPDATE account_deletion_objects SET erased_at=coalesce(erased_at,clock_timestamp()),
            next_check_at=clock_timestamp()+interval '1 hour' WHERE storage_key=$1`,
            [claim.key],
          );
        });
        return true;
      } finally {
        await abandonStorageLease(pool, claim);
      }
    },
  };
}
export type AccountDeletionRepository = ReturnType<
  typeof createPgAccountDeletionRepository
>;
