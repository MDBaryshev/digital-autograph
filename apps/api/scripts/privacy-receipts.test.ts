import { expect, it } from 'vitest';
import { parseDeletionManifest } from '../../../scripts/privacy-receipts.mjs';
const manifest = {
  format: 'supcube-deletion-receipts-v1',
  generatedAt: '2026-12-18T12:00:00Z',
  userIds: ['00000000-0000-4000-8000-000000000001'],
};
it('accepts only a bounded, unique list of deletion subjects with the known format', () => {
  expect(parseDeletionManifest(manifest)).toEqual(manifest);
  for (const value of [
    null,
    {},
    { ...manifest, format: 'other' },
    { ...manifest, userIds: ['arbitrary SQL'] },
    { ...manifest, userIds: [...manifest.userIds, ...manifest.userIds] },
    { ...manifest, generatedAt: 'invalid' },
    { ...manifest, extra: true },
  ])
    expect(() => parseDeletionManifest(value)).toThrow(
      'Invalid deletion receipts',
    );
});
