import Fastify from 'fastify';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  PublicShare,
  ShareRepository,
} from '@digital-autograph/notifications';
import { registerSharingRoutes } from './sharing-http';
import * as cards from './share-card';

const shareId = 'a2222222-2222-4222-8222-222222222222';
const otherId = 'a3333333-3333-4333-8333-333333333333';
const cardPath = `/public/shares/${shareId}/card`;
const share: PublicShare = {
  id: shareId,
  wallId: 'a1111111-1111-4111-8111-111111111111',
  slotId: null,
  slotNumber: null,
  creator: 'Synthetic creator',
  publicAlias: null,
  event: 'final_wall',
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  const repository = {
    list: vi.fn<ShareRepository['list']>(),
    public: vi.fn<ShareRepository['public']>().mockResolvedValue(share),
    create: vi.fn<ShareRepository['create']>(),
    revoke: vi.fn<ShareRepository['revoke']>(),
    interact: vi.fn<ShareRepository['interact']>(),
  } satisfies ShareRepository;
  const app = Fastify();
  registerSharingRoutes(app, repository);
  return { app, repository };
}

afterEach(() => vi.restoreAllMocks());

it.each(['lookup', 'render'] as const)(
  'rejects excess anonymous GET/HEAD requests while %s is pending, without queuing work',
  async (stage) => {
    const { app, repository } = fixture();
    const gate = deferred();
    if (stage === 'lookup')
      repository.public.mockImplementation(async () => {
        await gate.promise;
        return share;
      });
    const render = vi
      .spyOn(cards, 'renderShareCard')
      .mockImplementation(async () => {
        if (stage === 'render') await gate.promise;
        return Buffer.from('synthetic PNG response');
      });
    await app.ready();
    const admitted = [
      app.inject({ method: 'GET', url: cardPath }).then((r) => r),
      app
        .inject({ method: 'HEAD', url: `/public/shares/${otherId}/card` })
        .then((r) => r),
    ];
    const completed: number[] = [];
    const overflow: Promise<unknown>[] = [];
    try {
      await vi.waitFor(() => {
        expect(
          stage === 'lookup' ? repository.public : render,
        ).toHaveBeenCalledTimes(2);
      });
      for (let i = 0; i < 16; i++) {
        // Different IDs, query strings, an encoded ID and implicit HEAD all
        // consume the same budget; no per-client/per-share map can be bypassed.
        const id = i % 2 ? otherId : shareId.replace('a', '%61');
        overflow.push(
          app
            .inject({
              method: i % 2 ? 'HEAD' : 'GET',
              url: `/public/shares/${id}/card?nonce=${i}`,
            })
            .then((response) => {
              completed.push(response.statusCode);
              expect(response.statusCode).toBe(503);
              expect(response.headers['retry-after']).toBe('3');
              expect(response.headers['cache-control']).toBe('no-store');
              if (i % 2 === 0)
                expect(response.json()).toEqual({
                  error: { code: 'CARD_BUSY' },
                });
            }),
        );
      }
      // Refusals must finish before the stalled lookup/render is released.
      await vi.waitFor(() => expect(completed).toHaveLength(16));
      await Promise.all(overflow);
      expect(repository.public).toHaveBeenCalledTimes(2);
      expect(render).toHaveBeenCalledTimes(stage === 'render' ? 2 : 0);
      gate.resolve();
      expect((await Promise.all(admitted)).map((r) => r.statusCode)).toEqual([
        200, 200,
      ]);
      expect((await app.inject(cardPath)).statusCode).toBe(200);
      expect(render).toHaveBeenCalledTimes(3);
    } finally {
      gate.resolve();
      await Promise.allSettled([...admitted, ...overflow]);
      await app.close();
    }
  },
);

it.each(['lookup', 'render'] as const)(
  'releases the card permit after a %s error',
  async (stage) => {
    const { app, repository } = fixture();
    const render = vi
      .spyOn(cards, 'renderShareCard')
      .mockResolvedValue(Buffer.from('synthetic PNG response'));
    const failure = Error('Synthetic failure');
    if (stage === 'lookup') repository.public.mockRejectedValue(failure);
    else render.mockRejectedValue(failure);
    try {
      for (let i = 0; i < 3; i++)
        expect((await app.inject(cardPath)).statusCode).toBe(500);
      repository.public.mockResolvedValue(share);
      render.mockResolvedValue(Buffer.from('synthetic PNG response'));
      expect((await app.inject(cardPath)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  },
);

it('serves a real PNG and rechecks publication on every request without leaking permits on 404s', async () => {
  const { app, repository } = fixture();
  const render = vi.spyOn(cards, 'renderShareCard');
  try {
    const response = await app.inject(cardPath);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(await sharp(response.rawPayload).metadata()).toMatchObject({
      format: 'png',
      width: 1200,
      height: 630,
    });
    repository.public.mockResolvedValue(null);
    for (let i = 0; i < 3; i++) {
      const missing = await app.inject(cardPath);
      expect(missing.statusCode).toBe(404);
      expect(missing.headers['cache-control']).toBe('no-store');
    }
    expect(render).toHaveBeenCalledOnce();
    repository.public.mockResolvedValue(share);
    expect((await app.inject(cardPath)).statusCode).toBe(200);
    expect(render).toHaveBeenCalledTimes(2);
    expect(repository.public).toHaveBeenCalledTimes(7);
  } finally {
    await app.close();
  }
}, 15000);
