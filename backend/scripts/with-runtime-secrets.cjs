const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function loadRuntimeSecrets(environment = process.env) {
  const developmentDirectory = environment.UNISSENTIAL_RUNTIME_SECRETS_DIR;
  if (developmentDirectory) {
    const scope = environment.UNISSENTIAL_SECRET_SCOPE;
    if (scope !== 'backend' && scope !== 'migration') {
      throw new Error('Invalid Unissential runtime secret scope');
    }
    const read = (filename) => {
      const value = fs.readFileSync(path.join(developmentDirectory, filename), 'utf8').replace(/\r?\n$/, '');
      if (!value) throw new Error(`Required runtime secret ${filename} is empty`);
      return value;
    };
    const escape = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    );
    const user = escape(read('db-user'));
    const password = escape(read('db-password'));
    environment.DATABASE_URL = `postgresql://${user}:${password}@postgres:5432/unissential` +
      '?schema=public&sslmode=require&sslaccept=strict&sslcert=%2Frun%2Fdevelopment%2Fca.crt';
    if (scope === 'backend') {
      environment.JWT_SECRET = read('jwt-secret');
      environment.SMTP_USER = read('smtp-user');
      environment.SMTP_PASSWORD = read('smtp-password');
      environment.EMAIL_FROM = read('email-from');
    }
    return;
  }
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
