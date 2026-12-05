import { describe, expect, it } from 'vitest';
import { planFirstInstall } from '../../../scripts/plan-first-install.mjs';

const valid = () => ({
  environment: 'staging',
  domains: { web: 'subcube.ru', api: 'api.subcube.ru' },
  database: { host: 'postgres', published: false, network: 'internal', empty: true },
  images: Object.fromEntries(['api', 'web', 'worker', 'migration', 'postgres', 'caddy'].map((name) => [name, `sha256:${'a'.repeat(64)}`])),
  flags: Object.fromEntries(['DISABLE_NEW_PAYMENTS', 'DISABLE_FREE_CLAIMS'].map((name) => [name, true]).concat(['YANDEX_AUTH_ENABLED', 'YANDEX_AUTH_APPROVED', 'EMAIL_AUTH_ENABLED', 'TELEGRAM_LINK_ENABLED', 'COMMUNITY_CUBE_PUBLICATION_ENABLED', 'CREATOR_PROFILE_PUBLICATION_APPROVED', 'ENABLE_TEST_AUTH_SEAM'].map((name) => [name, false]))),
});

describe('first-install plan', () => {
  it('returns a deterministic plan without executing commands', () => {
    const config = valid();
    const first = planFirstInstall(config);
    expect(planFirstInstall(config)).toEqual(first);
    expect(first.execution).toBe('none');
    expect(first.requirements.length).toBeGreaterThan(5);
  });

  it.each([
    ['public database', (c: ReturnType<typeof valid>) => { c.database.published = true; }],
    ['wrong domain', (c: ReturnType<typeof valid>) => { c.domains.web = 'supcube.ru'; }],
    ['unrelated domain', (c: ReturnType<typeof valid>) => { c.domains.web = 'example.com'; c.domains.api = 'api.example.com'; }],
    ['mutable image', (c: ReturnType<typeof valid>) => { c.images.api = 'latest'; }],
    ['payments enabled', (c: ReturnType<typeof valid>) => { c.flags.DISABLE_NEW_PAYMENTS = false; }],
    ['claims enabled', (c: ReturnType<typeof valid>) => { c.flags.DISABLE_FREE_CLAIMS = false; }],
    ['test auth enabled', (c: ReturnType<typeof valid>) => { c.flags.ENABLE_TEST_AUTH_SEAM = true; }],
    ['publication enabled', (c: ReturnType<typeof valid>) => { c.flags.COMMUNITY_CUBE_PUBLICATION_ENABLED = true; }],
    ['unknown safety flag', (c: ReturnType<typeof valid>) => { delete c.flags.EMAIL_AUTH_ENABLED; }],
  ])('rejects %s', (_label, mutate) => {
    const config = valid();
    mutate(config);
    expect(() => planFirstInstall(config)).toThrow();
  });

  it('accepts the previously configured supcube.ru pair consistently', () => {
    const config = valid();
    config.domains = { web: 'supcube.ru', api: 'api.supcube.ru' };
    expect(planFirstInstall(config).execution).toBe('none');
  });
});
