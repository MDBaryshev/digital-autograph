import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const digest = /^sha256:[a-f0-9]{64}$/;
const hash = /^[a-f0-9]{64}$/;
const imageNames = ['api', 'web', 'worker', 'migration', 'postgres', 'caddy'];
const domainPairs = [
  {
    web: 'supcube.ru',
    api: 'api.supcube.ru',
    caddyConfig: 'Caddyfile.supcube',
  },
  {
    web: 'subcube.ru',
    api: 'api.subcube.ru',
    caddyConfig: 'Caddyfile.subcube',
  },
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
  'FIRST_USE_ENFORCEMENT_ENABLED',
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
        pair.web === config.domains?.web &&
        pair.api === config.domains?.api &&
        pair.caddyConfig === config.caddyConfig,
    ),
    'Use one exact domain pair with its matching Caddy configuration',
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
    hasExactKeys(config.archives, imageNames) &&
      imageNames.every(
        (name) =>
          hasExactKeys(config.archives[name], ['file', 'sha256']) &&
          typeof config.archives[name].file === 'string' &&
          /^[a-z0-9][a-z0-9._-]{0,123}\.tar(?:\.gz)?$/.test(
            config.archives[name].file,
          ) &&
          typeof config.archives[name].sha256 === 'string' &&
          hash.test(config.archives[name].sha256),
      ),
    'Every image needs a safe archive filename and exact SHA-256',
  );
  const archiveHashes = new Map();
  for (const name of imageNames) {
    const { file, sha256 } = config.archives[name];
    const previous = archiveHashes.get(file);
    requireCondition(
      !previous || previous === sha256,
      'Shared archive filename must have one consistent SHA-256',
    );
    archiveHashes.set(file, sha256);
  }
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
  const archiveGroups = [...archiveHashes].map(([file, sha256]) => ({
    file,
    sha256,
    images: imageNames.filter((name) => config.archives[name].file === file),
  }));
  const checksumManifest = archiveGroups
    .map(({ file, sha256 }) => `${sha256}  ${file}`)
    .join('\n')
    .concat('\n');
  const appImages = new Set(['api', 'web', 'worker', 'migration']);
  const imageChecks = imageNames.map((name) => ({
    name,
    imageId: config.images[name],
    archive: config.archives[name].file,
    os: 'linux',
    architecture: 'amd64',
    ...(appImages.has(name) ? { revision: config.sourceSha } : {}),
  }));
  const composeFiles = [
    'deploy/compose.yaml',
    'deploy/compose.staging.yaml',
    'deploy/compose.manual.yaml',
  ];
  const composeCommand = `docker compose -f ${composeFiles.join(' -f ')} `;
  const imageInspectCommands = imageChecks.map(({ imageId, revision }) => {
    const format = revision
      ? `{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}`
      : '{{.Id}} {{.Os}}/{{.Architecture}}';
    const expected = revision
      ? `${imageId} linux/amd64 ${revision}`
      : `${imageId} linux/amd64`;
    return `test "$(docker image inspect --format '${format}' '${imageId}')" = '${expected}'`;
  });
  const archiveLoadCommands = archiveGroups.map(
    ({ file }) => `docker load --input '${file}'`,
  );
  const caddyPath = `deploy/${config.caddyConfig}`;
  const imageEnv = Object.fromEntries(
    imageNames.map((name) => [
      `${name.toUpperCase()}_IMAGE`,
      config.images[name],
    ]),
  );
  const composeEnv = [
    `WEB_DOMAIN=${config.domains.web}`,
    `API_DOMAIN=${config.domains.api}`,
    `CADDY_CONFIG="$PWD/${caddyPath}"`,
    ...Object.entries(imageEnv).map(([name, value]) => `${name}='${value}'`),
  ].join(' ');

  return {
    mode: 'plan-only',
    execution: 'none',
    readiness: 'unverified-prerequisites-only',
    sourceSha: config.sourceSha,
    domains: { web: config.domains.web, api: config.domains.api },
    caddyConfig: config.caddyConfig,
    images: Object.fromEntries(
      imageNames.map((name) => [name, config.images[name]]),
    ),
    archives: config.archives,
    imageEnvironment: imageEnv,
    archiveGroups,
    checksumManifest,
    imageChecks,
    compose: {
      files: composeFiles,
      caddyConfig: caddyPath,
      wwwRedirect: `www.${config.domains.web} -> https://${config.domains.web}{uri}`,
    },
    orderedSteps: [
      {
        id: 'dns-preflight',
        description:
          'Read current A, AAAA, CNAME and TTL values for apex, www and api; record them and confirm control and target IP without changing records.',
        runbook: 'docs/operations/subcube-launch.md#dns-and-https',
      },
      {
        id: 'transfer-archives',
        description:
          'Transfer every unique image archive to the approved host-side staging directory; this plan does not claim transfer occurred.',
      },
      {
        id: 'verify-archive-hashes',
        description:
          'Compare archive bytes against checksumManifest before loading any image.',
        command: 'sha256sum --check offline-images.sha256',
      },
      {
        id: 'verify-docker',
        description:
          'Confirm Docker Engine and Compose are installed and available to the restricted operator account before loading images.',
      },
      {
        id: 'load-archives',
        description:
          'Load each unique archive once; shared application archive is deduplicated.',
        commands: archiveLoadCommands,
      },
      {
        id: 'verify-local-images',
        description:
          'Inspect all six local image IDs and linux/amd64 architecture; app images must carry this exact source revision label.',
        checks: imageChecks,
        commands: imageInspectCommands,
      },
      {
        id: 'review-compose-and-caddy',
        description: `Validate the exact ${caddyPath} through compose.manual.yaml; it serves ${config.domains.web}, ${config.domains.api}, and the HTTPS www redirect.`,
        command: `${composeEnv} ${composeCommand}config --quiet`,
      },
      {
        id: 'start-postgres',
        description:
          'Only after every archive hash and all six local image inspections pass, start PostgreSQL; no other service starts in this step.',
        command: `${composeEnv} ${composeCommand}up -d postgres`,
      },
    ],
    requirements: [
      'This is a plan only; it does not attest archive transfer, checksum verification, Docker load, image inspection, DNS changes or service readiness.',
      'Use the accepted source SHA. Verify linux/amd64, immutable image IDs, the exact source revision label on all four application images, and migration order.',
      'Complete the read-only DNS preflight in docs/operations/subcube-launch.md before any DNS change; do not apply DNS from this plan.',
      'Transfer and SHA-256 verify every unique archive, docker load it once, then compare all six expected local image IDs before any compose up command.',
      'Install Docker Engine/Compose; prepare host firewall, SSH restrictions, private env files and backups.',
      `Use deploy/compose.yaml, deploy/compose.staging.yaml and deploy/compose.manual.yaml with exact ${caddyPath}; verify postgres has no published ports and uses an internal network.`,
      'Start PostgreSQL only with separate bootstrap credentials; inspect empty-database acceptance via deploy/postgres-preflight.sql.',
      'Apply reviewed postgres-bootstrap.sql, migrations, then postgres-runtime.sql using psql from deploy/.',
      'Verify restricted API/worker roles, SCRAM rejection for a wrong password, private object storage, and restore from backup.',
      'Start API, worker and web with payments, free claims, auth and publication disabled; verify health and HTTPS before any provider acceptance.',
      'Keep sign-in and payment providers disabled until their configuration and acceptance are complete; verify private storage before accepting uploads.',
    ],
    proposedCommands: [
      'sha256sum --check offline-images.sha256',
      'docker version && docker compose version',
      ...archiveLoadCommands,
      ...imageInspectCommands,
      `${composeEnv} ${composeCommand}config --quiet`,
      `${composeEnv} ${composeCommand}up -d postgres`,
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
