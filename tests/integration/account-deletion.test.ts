import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createDatabase,
  migrate,
  createPgAccountDeletionRepository,
  createPgSessionRepository,
  createPgWallRepository,
  createPgAutographRepository,
  createPgCommunityCubeRepository,
  createPgAppearanceRepository,
} from '../../packages/db/src/index';
import { SessionService } from '../../packages/auth/src/index';
import { buildApi } from '../../apps/api/src/app';
import { registerAccountDeletion } from '../../apps/api/src/account-deletion';
import { scram, sqlScript } from '../../deploy/manual-deploy.mjs';
import { acceptedSession } from './first-use-fixtures';

const base = process.env.TEST_DATABASE_URL;
if (
  !base ||
  new URL(base).pathname !== '/autograph_test' ||
  !['localhost', '127.0.0.1'].includes(new URL(base).hostname)
)
  throw Error('Isolated local test DB required');
const control = createDatabase(base);
const name = 'deletion_' + randomUUID().replaceAll('-', '');
const url = new URL(base);
url.pathname = '/' + name;
const admin = createDatabase(url.href);
const passwords = ['api', 'worker', 'migrator'].map(
  (role) => `synthetic-deletion-${role}-0123456789`,
);
const roleDbs = ['api', 'worker'].map((role, i) => {
  const u = new URL(url);
  u.username = 'da_' + role;
  u.password = passwords[i]!;
  return createDatabase(u.href);
});
const api = roleDbs[0]!,
  worker = roleDbs[1]!;
const sessions = new SessionService(createPgSessionRepository(api.pool), 3600);
const requests = createPgAccountDeletionRepository(api.pool);
const cleanup = createPgAccountDeletionRepository(worker.pool);
const origin = 'http://127.0.0.1:3000';
const auth = {
  appEnvironment: 'test' as const,
  sessionTtlSeconds: 3600,
  trustedWebOrigins: [origin],
};
const app = buildApi(api, sessions, auth);
registerAccountDeletion(app, requests, auth);
let created = false,
  rolesOwned = false;
beforeAll(async () => {
  expect(
    (
      await control.pool.query(
        "SELECT 1 FROM pg_roles WHERE rolname IN ('da_api','da_worker','da_migrator')",
      )
    ).rows,
  ).toHaveLength(0);
  await control.pool.query(`CREATE DATABASE ${name}`);
  created = true;
  await migrate(admin.db, { migrationsFolder: 'packages/db/drizzle' });
  await admin.pool.query(
    passwords
      .map(
        (p, i) =>
          `SET destka.${['api', 'worker', 'migrator'][i]}_scram='${scram(p)}';`,
      )
      .join('\n') + sqlScript('deploy', 'postgres-bootstrap.sql'),
  );
  rolesOwned = true;
  await admin.pool.query(sqlScript('deploy', 'postgres-runtime.sql'));
  await app.ready();
});
beforeEach(async () => {
  await admin.pool.query('TRUNCATE users CASCADE');
});
afterAll(async () => {
  await app.close();
  await Promise.all(roleDbs.map((d) => d.close()));
  await admin.close();
  if (created) await control.pool.query(`DROP DATABASE ${name} WITH (FORCE)`);
  if (rolesOwned)
    await control.pool.query('DROP ROLE da_api,da_worker,da_migrator');
  await control.close();
});
async function person() {
  const id = randomUUID();
  await admin.pool.query('INSERT INTO users(id) VALUES($1)', [id]);
  const token = (await acceptedSession(sessions, admin, id)).token;
  return { id, token, headers: { cookie: `da_session=${token}`, origin } };
}
async function content(userId: string) {
  const creator = randomUUID(),
    wall = randomUUID(),
    autograph = randomUUID(),
    asset = randomUUID();
  await admin.pool.query(
    'INSERT INTO creators(id,owner_user_id) VALUES($1,$2)',
    [creator, userId],
  );
  await admin.pool.query(
    "INSERT INTO creator_profiles(creator_id,slug,display_name) VALUES($1,$2,'Private name')",
    [creator, 'u-' + creator],
  );
  await admin.pool.query(
    "INSERT INTO walls(id,creator_id,status) VALUES($1,$2,'live')",
    [wall, creator],
  );
  await admin.pool.query(
    "INSERT INTO autographs(id,user_id,source,status) VALUES($1,$2,'canvas','ready')",
    [autograph, userId],
  );
  const key = `autographs/${autograph}/original/private.png`;
  await admin.pool.query(
    `INSERT INTO autograph_assets(id,autograph_id,role,status,storage_key,expected_content_type,expected_size_bytes,verified_size_bytes,upload_expires_at,uploaded_at)
    VALUES($1,$2,'original','uploaded',$3,'image/png',100,100,now()+interval '1 hour',now())`,
    [asset, autograph, key],
  );
  await admin.pool.query(
    "INSERT INTO email_credentials(user_id,email,password_hash) VALUES($1,$2,'synthetic-hash')",
    [userId, userId + '@example.test'],
  );
  await admin.pool.query(
    "INSERT INTO social_identities(user_id,provider,provider_user_id) VALUES($1,'yandex',$2)",
    [userId, 'subject-' + userId],
  );
  await createPgAppearanceRepository(api.pool).save(
    userId,
    {
      title: 'Private title',
      description: 'Private description',
      avatarDataUrl: null,
      coverDataUrl: null,
    },
    'none',
  );
  return { creator, wall, autograph, asset, key };
}
it('requires an authenticated owner, trusted Origin and an explicit confirmation; ignores no supplied subject', async () => {
  const p = await person(),
    other = await person();
  expect(
    (
      await app.inject({
        method: 'POST',
        url: '/me/deletion',
        payload: { confirmed: true },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (
      await app.inject({
        method: 'POST',
        url: '/me/deletion',
        headers: { ...p.headers, origin: 'https://evil.invalid' },
        payload: { confirmed: true },
      })
    ).statusCode,
  ).toBe(403);
  for (const payload of [
    {},
    { confirmed: false },
    { confirmed: true, userId: other.id },
  ])
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/me/deletion',
          headers: p.headers,
          payload,
        })
      ).statusCode,
    ).toBe(400);
  expect(
    (await admin.pool.query('SELECT 1 FROM account_deletions')).rowCount,
  ).toBe(0);
});
it('revokes all sessions, archives the owned Wall, withdraws cube publication and preserves immutable evidence', async () => {
  const p = await person(),
    other = await person(),
    f = await content(p.id);
  const second = await sessions.createSession(p.id);
  await admin.pool.query(
    'INSERT INTO community_cube_placements(user_id,autograph_id,request_id,generation,cell) VALUES($1,$2,$3,1,1)',
    [p.id, f.autograph, randomUUID()],
  );
  const before = await admin.pool.query(
    'SELECT * FROM legal_evidence_events ORDER BY id',
  );
  const response = await app.inject({
    method: 'POST',
    url: '/me/deletion',
    headers: p.headers,
    payload: { confirmed: true },
  });
  expect(response.statusCode).toBe(202);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['set-cookie']).toContain('Max-Age=0');
  expect(await sessions.validateSession(p.token)).toBeNull();
  expect(await sessions.validateSession(second.token)).toBeNull();
  expect(await sessions.validateSession(other.token)).toBeTruthy();
  expect(
    await createPgWallRepository(api.pool).findPublicWall(f.wall),
  ).toBeNull();
  expect(
    await createPgWallRepository(api.pool).findPublicCreator('u-' + f.creator),
  ).toBeNull();
  expect(
    (await createPgCommunityCubeRepository(api.pool).snapshot()).occupiedCells,
  ).not.toContain(1);
  expect(
    (await admin.pool.query('SELECT status FROM walls WHERE id=$1', [f.wall]))
      .rows[0].status,
  ).toBe('archived');
  expect(
    (await admin.pool.query('SELECT * FROM legal_evidence_events ORDER BY id'))
      .rows,
  ).toEqual(before.rows);
  await expect(
    createPgAutographRepository(api.pool).create(p.id, 'canvas'),
  ).rejects.toThrow();
  await expect(
    createPgAutographRepository(api.pool).reserveOriginal(p.id, f.autograph, {
      assetId: randomUUID(),
      storageKey: 'not-authorized',
      contentType: 'image/png',
      sizeBytes: 10,
      expiresAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow();
});
it('scrubs only the deleted account under worker privileges, retries storage failures and re-erases late writes', async () => {
  const p = await person(),
    f = await content(p.id),
    other = await person(),
    g = await content(other.id);
  await requests.request(p.id);
  expect(await cleanup.scrubOne()).toBe(true);
  expect(await cleanup.scrubOne()).toBe(false);
  for (const table of [
    'email_credentials',
    'social_identities',
    'sessions',
    'account_appearance',
  ]) {
    expect(
      (
        await admin.pool.query(`SELECT 1 FROM ${table} WHERE user_id=$1`, [
          p.id,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await admin.pool.query(`SELECT 1 FROM ${table} WHERE user_id=$1`, [
          other.id,
        ])
      ).rowCount,
    ).toBeGreaterThan(0);
  }
  expect(
    (await admin.pool.query('SELECT status FROM users WHERE id=$1', [p.id]))
      .rows[0].status,
  ).toBe('anonymized');
  const objects = new Set([f.key, g.key]);
  await expect(
    cleanup.eraseOne(async () => {
      throw Error('synthetic unavailable');
    }),
  ).rejects.toThrow();
  expect(
    (await admin.pool.query('SELECT erased_at FROM account_deletion_objects'))
      .rows[0].erased_at,
  ).toBeNull();
  await admin.pool.query(
    'UPDATE account_deletion_objects SET next_check_at=now()',
  );
  expect(
    await cleanup.eraseOne(async (key) => {
      objects.delete(key);
    }),
  ).toBe(true);
  expect(objects.has(f.key)).toBe(false);
  expect(objects.has(g.key)).toBe(true);
  objects.add(f.key); // A timed-out PUT can arrive after a successful DELETE.
  await admin.pool.query(
    'UPDATE account_deletion_objects SET next_check_at=now()',
  );
  await cleanup.eraseOne(async (key) => {
    objects.delete(key);
  });
  expect(objects.has(f.key)).toBe(false);
  await expect(
    api.pool.query('DELETE FROM account_deletions'),
  ).rejects.toThrow();
  await expect(
    admin.pool.query("UPDATE users SET status='active' WHERE id=$1", [p.id]),
  ).rejects.toThrow('cannot be reactivated');
});
it('serializes duplicate requests with worker scrubbing and preserves the original receipt', async () => {
  const p = await person();
  await content(p.id);
  const first = await requests.request(p.id);
  const receipts = await Promise.all(
    Array.from({ length: 8 }, () => requests.request(p.id)),
  );
  expect(receipts.every((r) => r.requestedAt === first.requestedAt)).toBe(true);
  await Promise.all([cleanup.scrubOne(), requests.request(p.id)]);
  expect(
    (await admin.pool.query('SELECT 1 FROM account_deletions')).rowCount,
  ).toBe(1);
});

it('replays an external deletion receipt against a restored account before services reopen', async () => {
  const { replayDeletionManifest } =
    await import('../../scripts/privacy-receipts.mjs');
  const p = await person();
  const f = await content(p.id);
  const manifest = {
    format: 'supcube-deletion-receipts-v1' as const,
    generatedAt: new Date().toISOString(),
    userIds: [p.id, randomUUID()],
  };
  expect(await replayDeletionManifest(admin, manifest)).toEqual({
    matched: 1,
    applied: 0,
  });
  expect(await sessions.validateSession(p.token)).toBeTruthy();
  expect(await replayDeletionManifest(admin, manifest, true)).toEqual({
    matched: 1,
    applied: 1,
  });
  expect(await sessions.validateSession(p.token)).toBeNull();
  expect(
    await createPgWallRepository(api.pool).findPublicWall(f.wall),
  ).toBeNull();
  const receipt = (
    await admin.pool.query(
      'SELECT requested_at FROM account_deletions WHERE user_id=$1',
      [p.id],
    )
  ).rows[0];
  await replayDeletionManifest(admin, manifest, true);
  expect(
    (
      await admin.pool.query(
        'SELECT requested_at FROM account_deletions WHERE user_id=$1',
        [p.id],
      )
    ).rows[0],
  ).toEqual(receipt);
});

it('deletes the bytes of an approved derivative while preserving immutable moderation evidence', async () => {
  const p = await person(),
    f = await content(p.id);
  const cleaned = randomUUID(),
    approval = randomUUID();
  const key = `autographs/${f.autograph}/cleaned/approved.png`;
  await admin.pool.query(
    `INSERT INTO autograph_assets(id,autograph_id,role,status,storage_key,actual_content_type,verified_size_bytes,width,height,uploaded_at)
    VALUES($1,$2,'cleaned','uploaded',$3,'image/png',100,2,2,now())`,
    [cleaned, f.autograph, key],
  );
  await admin.pool.query(
    'INSERT INTO autograph_user_approvals(id,autograph_id,user_id,cleaned_asset_id) VALUES($1,$2,$3,$4)',
    [approval, f.autograph, p.id, cleaned],
  );
  await requests.request(p.id);
  await cleanup.scrubOne();
  const removed: string[] = [];
  while (
    await cleanup.eraseOne(async (k) => {
      removed.push(k);
    })
  ) {
    /* drain immediately due objects */
  }
  expect(new Set(removed)).toEqual(new Set([key, f.key]));
  expect(
    (
      await admin.pool.query(
        'SELECT id FROM autograph_user_approvals WHERE id=$1',
        [approval],
      )
    ).rowCount,
  ).toBe(1);
  await expect(
    admin.pool.query('DELETE FROM autograph_assets WHERE id=$1', [cleaned]),
  ).rejects.toThrow('immutable');
});

it('serializes Wall creation against deletion so a deleted owner cannot reopen publication', async () => {
  const p = await person(),
    creator = randomUUID();
  await admin.pool.query(
    'INSERT INTO creators(id,owner_user_id) VALUES($1,$2)',
    [creator, p.id],
  );
  const walls = createPgWallRepository(api.pool);
  await Promise.allSettled([
    walls.createOwnedWall(p.id, creator, {
      slotCount: 10,
      startAt: null,
      endAt: null,
    }),
    requests.request(p.id),
  ]);
  expect(
    (
      await admin.pool.query(
        "SELECT 1 FROM walls WHERE owner_user_id=$1 AND status<>'archived'",
        [p.id],
      )
    ).rowCount,
  ).toBe(0);
  await expect(
    walls.createOwnedWall(p.id, creator, {
      slotCount: 10,
      startAt: null,
      endAt: null,
    }),
  ).rejects.toThrow();
});

it("keeps another signer's financial placement history after erasing the Wall-owner profile", async () => {
  const { createPgPlacementHistoryRepository } =
    await import('../../packages/db/src/index');
  const owner = await person(),
    signer = await person(),
    f = await content(owner.id);
  await admin.pool.query(
    "INSERT INTO placements(slot_id,user_id,source) SELECT id,$1,'free_claim' FROM slots WHERE wall_id=$2 AND position=0",
    [signer.id, f.wall],
  );
  await requests.request(owner.id);
  await cleanup.scrubOne();
  const history = await createPgPlacementHistoryRepository(
    api.pool,
  ).listUserHistory(signer.id);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({
    wallId: f.wall,
    wallDisplayName: 'Deleted account',
    wallIsPublic: false,
  });
});

it('grants only the two narrow status operations, with no cross-role or general status updates', async () => {
  const p = await person();
  await expect(
    api.pool.query("UPDATE users SET status='disabled' WHERE id=$1", [p.id]),
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    api.pool.query('SELECT anonymize_account_for_deletion($1)', [p.id]),
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    worker.pool.query('SELECT disable_account_for_deletion($1)', [p.id]),
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    api.pool.query('SELECT disable_account_for_deletion($1)', [p.id]),
  ).rejects.toThrow('Deletion receipt required');
  await expect(
    worker.pool.query('SELECT result FROM ai_autograph_requests'),
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    worker.pool.query('SELECT password_hash FROM email_credentials'),
  ).rejects.toMatchObject({ code: '42501' });
  await expect(
    worker.pool.query('SELECT secret_hash FROM sessions'),
  ).rejects.toMatchObject({ code: '42501' });
});

it("physically erases only the deleted subject's objects through the real private S3 adapter", async () => {
  const { createPrivateS3Storage } =
    await import('../../packages/integrations/src/index');
  const storage = createPrivateS3Storage({
    endpoint: process.env.S3_ENDPOINT!,
    region: 'us-east-1',
    bucket: 'supcube-erasure-' + randomUUID(),
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  });
  const p = await person(),
    f = await content(p.id),
    otherKey = 'synthetic/other-account.png';
  try {
    await storage.bootstrapLocalBucket();
    await storage.putPrivateObject(f.key, Buffer.from('synthetic original'));
    await storage.putPrivateObject(otherKey, Buffer.from('unaffected'));
    await requests.request(p.id);
    await cleanup.scrubOne();
    expect(await cleanup.eraseOne((key) => storage.deleteObject(key))).toBe(
      true,
    );
    await expect(storage.getPrivateObject(f.key, 1024)).rejects.toThrow();
    expect((await storage.getPrivateObject(otherKey, 1024)).toString()).toBe(
      'unaffected',
    );
  } finally {
    await storage.deleteObject(otherKey);
    storage.close();
  }
});
