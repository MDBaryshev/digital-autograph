import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { fileHash, fingerprint } from '../deploy/manual-deploy.mjs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const imageNames = ['api', 'web', 'worker', 'migration'];
const maxArchiveBytes = 400 * 1024 * 1024;
const sourceLabel = 'org.opencontainers.image.revision';
const toolFiles = [
  'manual-deploy.mjs',
  'manual-env.mjs',
  'deploy-on-vm.sh',
  'Caddyfile',
  'Caddyfile.destka',
  'Caddyfile.subcube',
  'Caddyfile.supcube',
  'postgres-bootstrap.sql',
  'postgres-preflight.sql',
  'postgres-normalize.sql',
  'postgres-runtime.sql',
  'database-state.sql',
  'compose.yaml',
  'compose.staging.yaml',
  'compose.manual.yaml',
];
const digest = /^sha256:[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{64}$/;

class CandidatePackagingError extends Error {}

function requireCondition(condition, message) {
  if (!condition) throw new CandidatePackagingError(message);
}

export function validateCandidateImages(sourceSha, inspections) {
  requireCondition(
    typeof sourceSha === 'string' && /^[a-f0-9]{40}$/.test(sourceSha),
    'Invalid checkout SHA',
  );
  requireCondition(
    inspections &&
      typeof inspections === 'object' &&
      !Array.isArray(inspections) &&
      Object.keys(inspections).length === imageNames.length &&
      imageNames.every((name) => Object.hasOwn(inspections, name)),
    'Expected all four application images',
  );
  return Object.fromEntries(
    imageNames.map((name) => {
      const image = inspections[name];
      requireCondition(
        typeof image?.Id === 'string' &&
          digest.test(image.Id) &&
          image.Os === 'linux' &&
          image.Architecture === 'amd64' &&
          image.Config?.Labels?.[sourceLabel] === sourceSha,
        `Image source or platform mismatch: ${name}`,
      );
      return [
        name,
        { id: image.Id, revision: image.Config.Labels[sourceLabel] },
      ];
    }),
  );
}

export function candidateBundleManifest({
  sourceSha,
  images,
  archiveSha256,
  archiveBytes,
  migrations,
  toolBundleSha256,
}) {
  requireCondition(
    typeof sourceSha === 'string' && /^[a-f0-9]{40}$/.test(sourceSha),
    'Invalid checkout SHA',
  );
  requireCondition(
    images &&
      typeof images === 'object' &&
      !Array.isArray(images) &&
      Object.keys(images).length === imageNames.length &&
      imageNames.every(
        (name) =>
          typeof images[name]?.id === 'string' &&
          digest.test(images[name].id) &&
          images[name].revision === sourceSha,
      ),
    'Invalid candidate images',
  );
  requireCondition(
    typeof archiveSha256 === 'string' && sha.test(archiveSha256),
    'Invalid archive hash',
  );
  requireCondition(
    Number.isSafeInteger(archiveBytes) &&
      archiveBytes > 0 &&
      archiveBytes <= maxArchiveBytes,
    'Candidate archive exceeds the size limit',
  );
  requireCondition(
    typeof toolBundleSha256 === 'string' &&
      sha.test(toolBundleSha256) &&
      Array.isArray(migrations) &&
      migrations.length > 0 &&
      migrations.every(
        (entry) =>
          Number.isInteger(entry.created_at) &&
          typeof entry.hash === 'string' &&
          sha.test(entry.hash),
      ),
    'Invalid candidate tool or migration hashes',
  );
  return {
    schemaVersion: 1,
    bundleKind: 'application-image-preview',
    deploymentCompatible: false,
    releaseAccepted: false,
    sourceSha,
    platform: 'linux/amd64',
    images,
    archive: {
      file: 'application-images.tar.gz',
      sha256: archiveSha256,
      sizeBytes: archiveBytes,
    },
    migrations,
    toolBundleSha256,
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error || result.status !== 0)
    throw new CandidatePackagingError(
      `Candidate packaging command failed: ${command}`,
    );
  return result.stdout;
}

function main() {
  const [outputArg] = process.argv.slice(2);
  requireCondition(
    process.argv.length === 3,
    'External output directory required',
  );
  const root = process.cwd();
  const sourceSha = run('git', ['rev-parse', 'HEAD'], { cwd: root }).trim();
  requireCondition(/^[a-f0-9]{40}$/.test(sourceSha), 'Invalid checkout SHA');
  requireCondition(
    !run('git', ['status', '--porcelain'], { cwd: root }).trim(),
    'Clean checkout required',
  );
  requireCondition(
    process.env.IMAGE_TAG === sourceSha &&
      process.env.YC_REGISTRY_ID === 'candidate',
    'Candidate image tag must match the checked-out SHA',
  );
  const output = path.resolve(outputArg);
  requireCondition(
    !output.startsWith(root + path.sep) && output !== root,
    'Candidate output must be outside the checkout',
  );
  requireCondition(
    !existsSync(output),
    'Candidate output directory already exists',
  );

  const references = Object.fromEntries(
    imageNames.map((name) => [
      name,
      `cr.yandex/candidate/digital-autograph/${name}:${sourceSha}`,
    ]),
  );
  const inspections = Object.fromEntries(
    imageNames.map((name) => [
      name,
      JSON.parse(run('docker', ['image', 'inspect', references[name]]))[0],
    ]),
  );
  const images = validateCandidateImages(sourceSha, inspections);
  process.stdout.write(
    'Verified all four candidate image revisions and platforms.\n',
  );

  mkdirSync(output, { mode: 0o700 });
  const rawArchive = path.join(output, '.application-images.tar');
  const archive = path.join(output, 'application-images.tar.gz');
  try {
    run('docker', [
      'save',
      '--output',
      rawArchive,
      ...Object.values(references),
    ]);
    process.stdout.write(
      `Saved candidate image archive: ${statSync(rawArchive).size} bytes.\n`,
    );
    const fd = openSync(archive, 'wx', 0o600);
    try {
      run('gzip', ['-9', '-n', '-c', rawArchive], {
        stdio: ['ignore', fd, 'inherit'],
      });
    } finally {
      closeSync(fd);
    }
    unlinkSync(rawArchive);
    const archiveBytes = statSync(archive).size;
    process.stdout.write(
      `Compressed candidate image archive: ${archiveBytes} bytes; limit ${maxArchiveBytes} bytes.\n`,
    );
    requireCondition(
      archiveBytes <= maxArchiveBytes,
      'Candidate archive exceeds the 400 MiB limit',
    );
    const journal = JSON.parse(
      readFileSync('packages/db/drizzle/meta/_journal.json', 'utf8'),
    );
    const migrations = journal.entries.map((entry) => ({
      created_at: entry.when,
      hash: fileHash(`packages/db/drizzle/${entry.tag}.sql`),
    }));
    const toolBundleSha256 = fingerprint(
      Object.fromEntries(
        toolFiles.map((file) => [file, fileHash(path.join('deploy', file))]),
      ),
    );
    const manifest = candidateBundleManifest({
      sourceSha,
      images,
      archiveSha256: fileHash(archive),
      archiveBytes,
      migrations,
      toolBundleSha256,
    });
    writeFileSync(
      path.join(output, 'candidate-bundle.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o600, flag: 'wx' },
    );
  } catch (error) {
    for (const file of [rawArchive, archive])
      if (existsSync(file)) unlinkSync(file);
    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    // Only our fixed validation messages are safe to include; never dump child output.
    if (error instanceof CandidatePackagingError)
      process.stderr.write(`${error.message}\n`);
    process.stderr.write(
      'Candidate image packaging failed; no release was accepted or published.\n',
    );
    process.exitCode = 1;
  }
}
