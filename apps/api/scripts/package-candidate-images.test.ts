import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  candidateBundleManifest,
  validateCandidateImages,
} from '../../../scripts/package-candidate-images.mjs';

const sourceSha = 'b'.repeat(40);
const imageNames = ['api', 'web', 'worker', 'migration'];
const inspections = () =>
  Object.fromEntries(
    imageNames.map((name) => [
      name,
      {
        Id: `sha256:${name
          .padEnd(64, 'a')
          .slice(0, 64)
          .replace(/[^a-f0-9]/g, 'a')}`,
        Os: 'linux',
        Architecture: 'amd64',
        Config: { Labels: { 'org.opencontainers.image.revision': sourceSha } },
      },
    ]),
  );

it('accepts only all four linux/amd64 images labeled with the exact checkout SHA', () => {
  const verified = validateCandidateImages(sourceSha, inspections());
  expect(Object.keys(verified)).toEqual(imageNames);
  for (const name of imageNames)
    expect(verified[name]!.revision).toBe(sourceSha);
});

it.each([
  [
    'missing image',
    (images: ReturnType<typeof inspections>) => delete images.web,
  ],
  [
    'wrong platform',
    (images: ReturnType<typeof inspections>) => {
      images.api!.Architecture = 'arm64';
    },
  ],
  [
    'wrong image revision',
    (images: ReturnType<typeof inspections>) => {
      images.migration!.Config.Labels['org.opencontainers.image.revision'] =
        'c'.repeat(40);
    },
  ],
])('rejects candidate image with %s', (_label, mutate) => {
  const images = inspections();
  mutate(images);
  expect(() => validateCandidateImages(sourceSha, images)).toThrow();
});

it('marks the hashed preview bundle non-deployable and not release-accepted', () => {
  const images = validateCandidateImages(sourceSha, inspections());
  const manifest = candidateBundleManifest({
    sourceSha,
    images,
    archiveSha256: 'd'.repeat(64),
    archiveBytes: 1234,
    migrations: [{ created_at: 1, hash: 'e'.repeat(64) }],
    toolBundleSha256: 'f'.repeat(64),
  });
  expect(manifest).toMatchObject({
    bundleKind: 'application-image-preview',
    deploymentCompatible: false,
    releaseAccepted: false,
    sourceSha,
    platform: 'linux/amd64',
    archive: {
      file: 'application-images.tar.gz',
      sha256: 'd'.repeat(64),
      sizeBytes: 1234,
    },
  });
  expect(manifest).not.toHaveProperty('domains');
  expect(manifest).not.toHaveProperty('runtimeSecretIds');
});

it('rejects candidate archives above the explicit size cap', () => {
  expect(() =>
    candidateBundleManifest({
      sourceSha,
      images: validateCandidateImages(sourceSha, inspections()),
      archiveSha256: 'd'.repeat(64),
      archiveBytes: 400 * 1024 * 1024 + 1,
      migrations: [{ created_at: 1, hash: 'e'.repeat(64) }],
      toolBundleSha256: 'f'.repeat(64),
    }),
  ).toThrow(/size limit/i);
});

it('rejects non-string SHA values and image revisions that differ from source', () => {
  expect(() => validateCandidateImages([sourceSha], inspections())).toThrow();
  const images = validateCandidateImages(sourceSha, inspections());
  images.api!.revision = 'c'.repeat(40);
  expect(() =>
    candidateBundleManifest({
      sourceSha,
      images,
      archiveSha256: ['d'.repeat(64)],
      archiveBytes: 1234,
      migrations: [{ created_at: 1, hash: 'e'.repeat(64) }],
      toolBundleSha256: 'f'.repeat(64),
    }),
  ).toThrow();
});

it('can be imported without running packaging or setting process exit state', () => {
  const moduleUrl = new URL(
    '../../../scripts/package-candidate-images.mjs',
    import.meta.url,
  ).href;
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `await import(${JSON.stringify(moduleUrl)}); if (process.exitCode !== undefined) process.exit(2);`,
    ],
    { encoding: 'utf8' },
  );
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe('');
});
