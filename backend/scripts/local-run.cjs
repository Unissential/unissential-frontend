'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const dotenv = require('dotenv');

function localEnvironment(parent, platform = process.platform, action = process.argv[2]) {
  if (platform !== 'win32') return { ...parent };
  if (!parent.LOCALAPPDATA || !path.isAbsolute(parent.LOCALAPPDATA)) {
    throw new Error('LOCALAPPDATA must identify the local configuration directory');
  }
  const file = path.join(parent.LOCALAPPDATA, 'Unissential', 'backend.env');
  const values = dotenv.parse(fs.readFileSync(file));
  if (!values.DATABASE_URL) throw new Error('Local DATABASE_URL is missing');

  let url;
  try {
    url = new URL(values.DATABASE_URL);
  } catch {
    throw new Error('Local DATABASE_URL is invalid');
  }
  const parameters = [...url.searchParams];
  const normal = url.username === 'unissential_test' && parameters.length === 1;
  const maintenance =
    action === 'prisma' &&
    url.username === 'day022_offline_maint' &&
    parameters.length === 2 &&
    url.searchParams.get('options') ===
      '-c role=unissential_test -c lock_timeout=250ms -c statement_timeout=20000ms';
  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    url.port !== '55436' ||
    url.pathname !== '/unissential_test_day022_cdbe73959190_migration' ||
    !url.password ||
    url.hash ||
    (!normal && !maintenance) ||
    url.searchParams.get('schema') !== 'public'
  ) {
    throw new Error('Local DATABASE_URL does not match the approved target');
  }
  if (parent.DATABASE_URL !== undefined && parent.DATABASE_URL !== values.DATABASE_URL) {
    throw new Error('Inherited DATABASE_URL conflicts with the local configuration');
  }
  const environment = { ...parent };
  dotenv.populate(environment, values);
  return environment;
}

function command(action, args) {
  if (action === 'dev' && args.length === 0) {
    return [
      require.resolve('ts-node-dev/lib/bin.js'),
      '--respawn',
      '--transpile-only',
      '--require',
      'tsconfig-paths/register',
      'src/server.ts',
    ];
  }
  if (action === 'start' && args.length === 0) return ['dist/server.js'];
  if (action === 'prisma' && args.length > 0)
    return [require.resolve('prisma/build/index.js'), ...args];
  if (action === 'seed' && args.length === 0)
    return [require.resolve('ts-node/dist/bin.js'), 'prisma/seed.ts'];
  throw new Error('Usage: local-run.cjs dev|start|seed|prisma <arguments>');
}

function main() {
  const environment = localEnvironment(process.env, process.platform, process.argv[2]);
  const args = command(process.argv[2], process.argv.slice(3));
  const child = spawn(process.execPath, args, { env: environment, stdio: 'inherit' });
  child.on('error', (error) => {
    console.error(`Backend launcher failed: ${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    if (signal) {
      console.error(`Backend process terminated by ${signal}`);
      process.exitCode = 1;
    } else {
      process.exitCode = code === null ? 1 : code;
    }
  });
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`Backend launcher failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { localEnvironment, command };
