import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const digest = /^sha256:[a-f0-9]{64}$/;
const imageNames = ['api', 'web', 'worker', 'migration', 'postgres', 'caddy'];
const domainPairs = [
  { web: 'subcube.ru', api: 'api.subcube.ru' },
  { web: 'supcube.ru', api: 'api.supcube.ru' },
];
const flags = [
  'DISABLE_NEW_PAYMENTS',
  'DISABLE_FREE_CLAIMS',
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
  'ENABLE_TEST_AUTH_SEAM',
];

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function hasExactKeys(value, names) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  );
}

export function planFirstInstall(config) {
  requireCondition(
    config && typeof config === 'object',
    'Configuration object required',
  );
  requireCondition(
    config.environment === 'staging',
    'First install must start in staging',
  );
  requireCondition(
    typeof config.sourceSha === 'string' &&
      /^[a-f0-9]{40}$/.test(config.sourceSha),
    'A full lowercase source SHA is required',
  );
  requireCondition(
    domainPairs.some(
      (pair) =>
        pair.web === config.domains?.web && pair.api === config.domains?.api,
    ),
    'Use one of the known, matching Supcube domain pairs',
  );
  requireCondition(
    config.database?.host === 'postgres' &&
      config.database?.published === false &&
      config.database?.network === 'internal',
    'Database must be internal and unpublished',
  );
  requireCondition(
    config.database?.empty === true,
    'Database must be confirmed empty',
  );
  requireCondition(
    hasExactKeys(config.images, imageNames) &&
      imageNames.every(
        (name) =>
          typeof config.images[name] === 'string' &&
          digest.test(config.images[name]),
      ),
    'Images must contain only the required names and immutable sha256 digests',
  );
  requireCondition(
    hasExactKeys(config.flags, flags) &&
      flags.every(
        (name) => config.flags[name] === false || config.flags[name] === true,
      ),
    'Flags must contain only the required safety names with explicit booleans',
  );
  requireCondition(
    config.flags.DISABLE_NEW_PAYMENTS && config.flags.DISABLE_FREE_CLAIMS,
    'Payments and free claims must be disabled',
  );
  requireCondition(
    flags.slice(2).every((name) => config.flags[name] === false),
    'Auth, publication and test-auth flags must be disabled',
  );
  return {
    mode: 'plan-only',
    execution: 'none',
    sourceSha: config.sourceSha,
    domains: { web: config.domains.web, api: config.domains.api },
    images: Object.fromEntries(
      imageNames.map((name) => [name, config.images[name]]),
    ),
    requirements: [
      'Verify reviewed source SHA, linux/amd64 builds, immutable image IDs and migration order.',
      'Install Docker Engine/Compose; prepare host firewall, SSH restrictions, private env files and backups.',
      'Adapt and review deploy/compose.yaml with deploy/compose.staging.yaml; confirm postgres has no published ports and uses an internal network.',
      'Start PostgreSQL only with separate bootstrap credentials; inspect empty-database acceptance via deploy/postgres-preflight.sql.',
      'Apply reviewed postgres-bootstrap.sql, migrations, then postgres-runtime.sql using psql from deploy/.',
      'Verify restricted API/worker roles, SCRAM rejection for a wrong password, private object storage, and restore from backup.',
      'Start API, worker and web with payments, free claims, auth and publication disabled; verify health and HTTPS before any provider acceptance.',
      'Keep sign-in and payment providers disabled until their configuration and acceptance are complete; verify private storage before accepting uploads.',
    ],
    proposedCommands: [
      'docker compose -f deploy/compose.yaml -f deploy/compose.staging.yaml config --quiet',
      'docker compose -f deploy/compose.yaml -f deploy/compose.staging.yaml up -d postgres',
      'psql "$BOOTSTRAP_DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/postgres-preflight.sql',
    ],
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    if (process.argv.length !== 3)
      throw new Error('Supply one config JSON path');
    let config;
    try {
      config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    } catch {
      throw new Error('Configuration file could not be read or parsed');
    }
    process.stdout.write(
      `${JSON.stringify(planFirstInstall(config), null, 2)}\n`,
    );
  } catch {
    process.stderr.write(
      'First-install plan refused; check the supplied config and required fields.\n',
    );
    process.exitCode = 1;
  }
}
