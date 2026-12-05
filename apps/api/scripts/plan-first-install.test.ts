import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planFirstInstall } from '../../../scripts/plan-first-install.mjs';

const valid = () => ({
  environment: 'staging',
  sourceSha: 'b'.repeat(40),
  domains: { web: 'supcube.ru', api: 'api.supcube.ru' },
  caddyConfig: 'Caddyfile.supcube',
  database: {
    host: 'postgres',
    published: false,
    network: 'internal',
    empty: true,
  },
  images: Object.fromEntries(
    ['api', 'web', 'worker', 'migration', 'postgres', 'caddy'].map((name) => [
      name,
      `sha256:${'a'.repeat(64)}`,
    ]),
  ),
  archives: Object.fromEntries(
    [
      ['api', 'application-images.tar.gz', 'c'.repeat(64)],
      ['web', 'application-images.tar.gz', 'c'.repeat(64)],
      ['worker', 'application-images.tar.gz', 'c'.repeat(64)],
      ['migration', 'application-images.tar.gz', 'c'.repeat(64)],
      ['postgres', 'postgres.tar', 'd'.repeat(64)],
      ['caddy', 'caddy.tar', 'e'.repeat(64)],
    ].map(([name, file, sha256]) => [name, { file, sha256 }]),
  ),
  flags: Object.fromEntries(
    ['DISABLE_NEW_PAYMENTS', 'DISABLE_FREE_CLAIMS']
      .map((name) => [name, true])
      .concat(
        [
          'YANDEX_AUTH_ENABLED',
          'YANDEX_AUTH_APPROVED',
          'VK_AUTH_ENABLED',
          'VK_AUTH_APPROVED',
          'EMAIL_AUTH_ENABLED',
          'TELEGRAM_LINK_ENABLED',
          'AI_AUTOGRAPH_GENERATION_ENABLED',
          'AI_AUTOGRAPH_MODERATION_ENABLED',
          'COMMUNITY_CUBE_PUBLICATION_ENABLED',
          'CREATOR_PROFILE_PUBLICATION_APPROVED',
          'FIRST_USE_ENFORCEMENT_ENABLED',
          'ENABLE_TEST_AUTH_SEAM',
        ].map((name) => [name, false]),
      ),
  ),
});

describe('first-install plan', () => {
  it('returns a deterministic plan without executing commands', () => {
    const config = valid();
    const first = planFirstInstall(config);
    expect(planFirstInstall(config)).toEqual(first);
    expect(first.execution).toBe('none');
    expect(first.sourceSha).toBe(config.sourceSha);
    expect(first.domains).toEqual(config.domains);
    expect(first.images).toEqual(config.images);
    expect(first.requirements.length).toBeGreaterThan(5);
    expect(first.readiness).toBe('unverified-prerequisites-only');
    expect(first.caddyConfig).toBe('Caddyfile.supcube');
    expect(first.compose.files).toEqual([
      'deploy/compose.yaml',
      'deploy/compose.staging.yaml',
      'deploy/compose.manual.yaml',
    ]);
    expect(first.compose.wwwRedirect).toBe(
      'www.supcube.ru -> https://supcube.ru{uri}',
    );
    expect(first.archiveGroups).toHaveLength(3);
    expect(first.archiveGroups[0]).toEqual({
      file: 'application-images.tar.gz',
      sha256: 'c'.repeat(64),
      images: ['api', 'web', 'worker', 'migration'],
    });
  });

  it('rejects JSON arrays that would coerce into valid SHA strings', () => {
    const config = valid();
    expect(() =>
      planFirstInstall({ ...config, sourceSha: [config.sourceSha] }),
    ).toThrow();
    expect(() =>
      planFirstInstall({
        ...config,
        images: { ...config.images, api: [config.images.api] },
      }),
    ).toThrow();
  });

  it.each([
    [
      'public database',
      (c: ReturnType<typeof valid>) => {
        c.database.published = true;
      },
    ],
    [
      'wrong domain',
      (c: ReturnType<typeof valid>) => {
        c.domains.web = 'supcube.example';
      },
    ],
    [
      'unrelated domain',
      (c: ReturnType<typeof valid>) => {
        c.domains.web = 'example.com';
        c.domains.api = 'api.example.com';
      },
    ],
    [
      'mutable image',
      (c: ReturnType<typeof valid>) => {
        c.images.api = 'latest';
      },
    ],
    [
      'mixed domain and Caddy pair',
      (c: ReturnType<typeof valid>) => {
        c.caddyConfig = 'Caddyfile.subcube';
      },
    ],
    [
      'invalid source sha',
      (c: ReturnType<typeof valid>) => {
        c.sourceSha = 'short';
      },
    ],
    [
      'payments enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.DISABLE_NEW_PAYMENTS = false;
      },
    ],
    [
      'claims enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.DISABLE_FREE_CLAIMS = false;
      },
    ],
    [
      'test auth enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.ENABLE_TEST_AUTH_SEAM = true;
      },
    ],
    [
      'VK auth enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.VK_AUTH_ENABLED = true;
      },
    ],
    [
      'AI enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.AI_AUTOGRAPH_GENERATION_ENABLED = true;
      },
    ],
    [
      'AI moderation enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.AI_AUTOGRAPH_MODERATION_ENABLED = true;
      },
    ],
    [
      'publication enabled',
      (c: ReturnType<typeof valid>) => {
        c.flags.COMMUNITY_CUBE_PUBLICATION_ENABLED = true;
      },
    ],
    [
      'missing required safety flag',
      (c: ReturnType<typeof valid>) => {
        delete c.flags.EMAIL_AUTH_ENABLED;
      },
    ],
  ])('rejects %s', (_label, mutate) => {
    const config = valid();
    mutate(config);
    expect(() => planFirstInstall(config)).toThrow();
  });

  it('rejects an unknown mutable image entry', () => {
    const config = valid();
    config.images.extra = 'latest';
    expect(() => planFirstInstall(config)).toThrow();
  });

  it('requires safe archive names and consistent hashes for a shared archive', () => {
    const unsafe = valid();
    unsafe.archives.api.file = '../application-images.tar.gz';
    expect(() => planFirstInstall(unsafe)).toThrow();

    const inconsistent = valid();
    inconsistent.archives.web.sha256 = 'f'.repeat(64);
    expect(() => planFirstInstall(inconsistent)).toThrow(/consistent SHA-256/i);
  });

  it('orders checksum, unique loads, six image inspections, compose review, then postgres start', () => {
    const plan = planFirstInstall(valid());
    const command = plan.proposedCommands;
    const checksum = command.findIndex((item) =>
      item.startsWith('sha256sum --check'),
    );
    const firstLoad = command.findIndex((item) =>
      item.startsWith('docker load'),
    );
    const lastLoad = command.findLastIndex((item) =>
      item.startsWith('docker load'),
    );
    const firstInspect = command.findIndex((item) =>
      item.startsWith('test "$(docker image inspect'),
    );
    const lastInspect = command.findLastIndex((item) =>
      item.startsWith('test "$(docker image inspect'),
    );
    const compose = command.findIndex((item) =>
      item.includes('config --quiet'),
    );
    const postgres = command.findIndex((item) =>
      item.includes('up -d postgres'),
    );
    expect(checksum).toBeLessThan(firstLoad);
    expect(firstLoad).toBeLessThan(lastLoad);
    expect(lastLoad).toBeLessThan(firstInspect);
    expect(firstInspect).toBeLessThan(lastInspect);
    expect(lastInspect).toBeLessThan(compose);
    expect(compose).toBeLessThan(postgres);
    expect(
      command.filter((item) => item.startsWith('docker load')),
    ).toHaveLength(3);
    expect(plan.orderedSteps.map((step) => step.id)).toEqual([
      'dns-preflight',
      'transfer-archives',
      'verify-archive-hashes',
      'verify-docker',
      'load-archives',
      'verify-local-images',
      'review-compose-and-caddy',
      'start-postgres',
    ]);
    expect(plan.orderedSteps[0]?.runbook).toBe(
      'docs/operations/subcube-launch.md#dns-and-https',
    );
    expect(plan.imageEnvironment).toEqual({
      API_IMAGE: valid().images.api,
      WEB_IMAGE: valid().images.web,
      WORKER_IMAGE: valid().images.worker,
      MIGRATION_IMAGE: valid().images.migration,
      POSTGRES_IMAGE: valid().images.postgres,
      CADDY_IMAGE: valid().images.caddy,
    });
    expect(command.at(-3)).toContain('API_IMAGE=');
  });

  it('rejects an unknown enabled safety flag', () => {
    const config = valid();
    config.flags.PUBLIC_ORIGINALS_ENABLED = true;
    expect(() => planFirstInstall(config)).toThrow();
  });

  it('accepts the previously configured supcube.ru pair consistently', () => {
    const config = valid();
    config.domains = { web: 'subcube.ru', api: 'api.subcube.ru' };
    config.caddyConfig = 'Caddyfile.subcube';
    expect(planFirstInstall(config).execution).toBe('none');
  });

  it.each([
    ['supcube', 'deploy/Caddyfile.supcube', 'www.supcube.ru', 'api.supcube.ru'],
    ['subcube', 'deploy/Caddyfile.subcube', 'www.subcube.ru', 'api.subcube.ru'],
  ])(
    'uses the exact %s Caddy hostnames and www redirect',
    (_name, file, www, api) => {
      const config = readFileSync(file, 'utf8');
      const apex = www.replace(/^www\./, '');
      expect(config).toContain(`${www} {`);
      expect(config).toContain(`redir https://${apex}{uri} permanent`);
      expect(config).toContain(`${api} {`);
    },
  );

  it('spawns the CLI and emits valid nonempty JSON for a Windows path', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'first-install-'));
    try {
      const configPath = path.join(directory, 'config.json');
      const scriptPath = path.resolve('scripts/plan-first-install.mjs');
      writeFileSync(configPath, JSON.stringify(valid()));
      const result = spawnSync(process.execPath, [scriptPath, configPath], {
        encoding: 'utf8',
      });
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      expect(JSON.parse(result.stdout).sourceSha).toBe('b'.repeat(40));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('does not echo malformed input or file paths in errors', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'first-install-'));
    const sentinel = 'private-config-sentinel';
    try {
      const configPath = path.join(directory, `${sentinel}.json`);
      const scriptPath = path.resolve('scripts/plan-first-install.mjs');
      writeFileSync(configPath, `{"secret":"${sentinel}",`);
      const result = spawnSync(process.execPath, [scriptPath, configPath], {
        encoding: 'utf8',
      });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe('');
      expect(result.stderr).not.toContain(sentinel);
      expect(result.stderr).toContain('First-install plan refused');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
