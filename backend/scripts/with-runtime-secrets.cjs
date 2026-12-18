const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function loadRuntimeSecrets(environment = process.env) {
  const directory = environment.RUNTIME_SECRETS_DIR;
  if (!directory) return;

  for (const [name, filename] of [
    ['DATABASE_URL', 'database-url'],
    ['JWT_SECRET', 'jwt-secret'],
  ]) {
    let value;
    try {
      value = fs.readFileSync(path.join(directory, filename), 'utf8').trim();
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        throw new Error(`Required runtime secret ${filename} could not be loaded`);
      }
      throw error;
    }
    if (!value) throw new Error(`Required runtime secret ${filename} is empty`);
    environment[name] = value;
  }
}

function run() {
  loadRuntimeSecrets();
  const [command, ...args] = process.argv.slice(2);
  if (!command) throw new Error('A container command is required');

  const child = spawn(command, args, { stdio: 'inherit', env: process.env });
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  process.on('SIGINT', () => child.kill('SIGINT'));
  child.on('error', (error) => {
    console.error(`Container command could not start: ${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

if (require.main === module) run();

module.exports = { loadRuntimeSecrets };
