import { readFileSync } from 'node:fs';
import process from 'node:process';

const digest = /^sha256:[a-f0-9]{64}$/;
const domainPairs = [
  { web: 'subcube.ru', api: 'api.subcube.ru' },
  { web: 'supcube.ru', api: 'api.supcube.ru' },
];
const flags = [
  'DISABLE_NEW_PAYMENTS',
  'DISABLE_FREE_CLAIMS',
  'YANDEX_AUTH_ENABLED',
  'YANDEX_AUTH_APPROVED',
  'EMAIL_AUTH_ENABLED',
  'TELEGRAM_LINK_ENABLED',
  'COMMUNITY_CUBE_PUBLICATION_ENABLED',
  'CREATOR_PROFILE_PUBLICATION_APPROVED',
  'ENABLE_TEST_AUTH_SEAM',
];

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

export function planFirstInstall(config) {
  requireCondition(config && typeof config === 'object', 'Configuration object required');
  requireCondition(config.environment === 'staging', 'First install must start in staging');
  requireCondition(domainPairs.some((pair) => pair.web === config.domains?.web && pair.api === config.domains?.api), 'Use one of the known, matching Subcube domain pairs');
  requireCondition(config.database?.host === 'postgres' && config.database?.published === false && config.database?.network === 'internal', 'Database must be internal and unpublished');
  requireCondition(config.database?.empty === true, 'Database must be confirmed empty');
  requireCondition(config.images && ['api', 'web', 'worker', 'migration', 'postgres', 'caddy'].every((name) => digest.test(config.images[name] ?? '')), 'All images must use immutable sha256 digests');
  requireCondition(config.flags && flags.every((name) => config.flags[name] === false || config.flags[name] === true), 'Every safety flag must be explicitly boolean');
  requireCondition(config.flags.DISABLE_NEW_PAYMENTS && config.flags.DISABLE_FREE_CLAIMS, 'Payments and free claims must be disabled');
  requireCondition(flags.slice(2).every((name) => config.flags[name] === false), 'Auth, publication and test-auth flags must be disabled');
  return {
    mode: 'plan-only',
    execution: 'none',
    requirements: [
      'Verify reviewed source SHA, linux/amd64 builds, immutable image IDs and migration order.',
      'Install Docker Engine/Compose; prepare host firewall, SSH restrictions, private env files and backups.',
      'Adapt and review deploy/compose.yaml with deploy/compose.staging.yaml; confirm postgres has no published ports and uses an internal network.',
      'Start PostgreSQL only with separate bootstrap credentials; inspect empty-database acceptance via deploy/postgres-preflight.sql.',
      'Apply reviewed postgres-bootstrap.sql, migrations, then postgres-runtime.sql using psql from deploy/.',
      'Verify restricted API/worker roles, SCRAM rejection for a wrong password, private object storage, and restore from backup.',
      'Start API, worker and web with payments, free claims, auth and publication disabled; verify health and HTTPS before any provider acceptance.',
      'Keep all identity, email, storage and payment providers disabled until their configuration and acceptance are complete.',
    ],
    proposedCommands: [
      'docker compose -f deploy/compose.yaml -f deploy/compose.staging.yaml config --quiet',
      'docker compose -f deploy/compose.yaml -f deploy/compose.staging.yaml up -d postgres',
      'psql "$BOOTSTRAP_DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/postgres-preflight.sql',
    ],
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Supply one config JSON path');
    const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    process.stdout.write(`${JSON.stringify(planFirstInstall(config), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`First-install plan refused: ${error.message}\n`);
    process.exitCode = 1;
  }
}
