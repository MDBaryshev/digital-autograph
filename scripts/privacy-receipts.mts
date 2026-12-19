import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import process from 'node:process';
import {
  createDatabase,
  createPgAccountDeletionRepository,
} from '../packages/db/src/index';
import { loadDatabaseConfig } from '../packages/config/src/index';

const limit = 100_000;
const maxBytes = 16 * 1024 * 1024;
type Manifest = {
  format: 'supcube-deletion-receipts-v1';
  generatedAt: string;
  userIds: string[];
};
export function parseDeletionManifest(value: unknown): Manifest {
  if (!value || typeof value !== 'object')
    throw Error('Invalid deletion receipts');
  const m = value as Manifest;
  if (
    Object.keys(m).sort().join(',') !== 'format,generatedAt,userIds' ||
    m.format !== 'supcube-deletion-receipts-v1' ||
    typeof m.generatedAt !== 'string' ||
    !Number.isFinite(Date.parse(m.generatedAt)) ||
    !Array.isArray(m.userIds) ||
    m.userIds.length > limit ||
    m.userIds.some(
      (id) =>
        typeof id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          id,
        ),
    ) ||
    new Set(m.userIds).size !== m.userIds.length
  )
    throw Error('Invalid deletion receipts');
  return m;
}
export async function replayDeletionManifest(
  database: ReturnType<typeof createDatabase>,
  manifest: Manifest,
  apply = false,
) {
  let matched = 0;
  const repository = createPgAccountDeletionRepository(database.pool);
  for (const id of manifest.userIds) {
    if (
      !(await database.pool.query('SELECT 1 FROM users WHERE id=$1', [id]))
        .rowCount
    )
      continue;
    matched++;
    if (apply) await repository.request(id);
  }
  return { matched, applied: apply ? matched : 0 };
}
export async function runPrivacyReceipts(args: string[]) {
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(
      'Usage: pnpm privacy:receipts export /private/receipts.json\n       pnpm privacy:receipts replay /private/receipts.json [--apply]\nReplay defaults to a read-only plan. Apply only to an offline, migrated recovery database before starting services.\n',
    );
    return 0;
  }
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    const [mode, file, apply] = args;
    if (
      !file ||
      !['export', 'replay'].includes(mode!) ||
      (mode === 'export'
        ? args.length !== 2
        : !(args.length === 2 || (args.length === 3 && apply === '--apply')))
    )
      throw Error('Invalid arguments');
    let manifest: Manifest | undefined;
    if (mode === 'replay') {
      const handle = await open(
        file,
        constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > maxBytes)
          throw Error('Private regular file required');
        const bytes = Buffer.alloc(maxBytes + 1);
        let length = 0;
        while (length < bytes.length) {
          const part = await handle.read(
            bytes,
            length,
            bytes.length - length,
            null,
          );
          if (!part.bytesRead) break;
          length += part.bytesRead;
        }
        if (length > maxBytes) throw Error('Receipts too large');
        manifest = parseDeletionManifest(
          JSON.parse(
            new TextDecoder('utf-8', { fatal: true }).decode(
              bytes.subarray(0, length),
            ),
          ),
        );
      } finally {
        await handle.close();
      }
    }
    database = createDatabase(loadDatabaseConfig().DATABASE_URL);
    if (mode === 'export') {
      const result = await database.pool.query<{ user_id: string }>(
        'SELECT user_id FROM account_deletions ORDER BY user_id LIMIT $1',
        [limit + 1],
      );
      if (result.rows.length > limit) throw Error('Receipt limit exceeded');
      const output: Manifest = {
        format: 'supcube-deletion-receipts-v1',
        generatedAt: new Date().toISOString(),
        userIds: result.rows.map((r) => r.user_id),
      };
      const handle = await open(file, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify(output) + '\n');
        await handle.sync();
      } finally {
        await handle.close();
      }
      process.stdout.write(
        JSON.stringify({ exported: output.userIds.length }) + '\n',
      );
    } else
      process.stdout.write(
        JSON.stringify(
          await replayDeletionManifest(
            database,
            manifest!,
            apply === '--apply',
          ),
        ) + '\n',
      );
    return 0;
  } catch {
    process.stderr.write(
      'Deletion receipt operation failed; verify private paths, migrated database and arguments. No data or credentials are logged.\n',
    );
    return 1;
  } finally {
    await database?.close();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  process.exitCode = await runPrivacyReceipts(process.argv.slice(2));
