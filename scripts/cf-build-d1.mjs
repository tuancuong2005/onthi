import { spawnSync } from 'node:child_process';

const DB_NAME = 'onthi-db';
const args = process.argv.slice(2);
const isLocal = args.includes('--local');
const isRemote = args.includes('--remote');
const isAuto = args.includes('--auto');

function runMigration(targetFlag) {
  console.log(`[D1] Dang ap dung migrations cho "${DB_NAME}" (${targetFlag})...`);

  const result = spawnSync(
    'npx',
    ['wrangler', 'd1', 'migrations', 'apply', DB_NAME, targetFlag],
    {
      stdio: ['pipe', 'inherit', 'inherit'],
      input: 'y\n',
      shell: true,
      env: {
        ...process.env,
        CI: 'true',
      },
    }
  );

  return result.status === 0;
}

if (isLocal) {
  const ok = runMigration('--local');
  process.exit(ok ? 0 : 1);
}

if (isRemote) {
  const ok = runMigration('--remote');
  process.exit(ok ? 0 : 1);
}

if (isAuto) {
  const isCloudflareCI = Boolean(
    process.env.WORKERS_CI ||
      process.env.CF_PAGES ||
      process.env.CLOUDFLARE_API_TOKEN
  );

  if (!isCloudflareCI) {
    console.log('[D1] Moi truong local: bo qua auto-migrate remote (dung npm run db:migrate:local de chay local).');
    process.exit(0);
  }

  const ok = runMigration('--remote');
  if (!ok) {
    console.warn(
      '[D1] Khong the chay migration trong buoc build (co the do token build khong cap quyen D1). ' +
        'Worker se tu dong khoi tao bang D1 o runtime khi co request dau tien.'
    );
  }
  process.exit(0);
}

console.log('Cach dung: node scripts/cf-build-d1.mjs --local | --remote | --auto');
process.exit(0);
