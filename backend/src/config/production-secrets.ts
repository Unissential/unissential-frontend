const placeholder = /(?:change[-_ ]?me|replace[-_ ]?me|your[-_ ]?(?:password|secret)|<[^>]+>)/i;

export function validateProductionJwtSecret(jwtSecret: string | undefined): void {
  if (
    !jwtSecret ||
    jwtSecret.length < 32 ||
    jwtSecret.trim() !== jwtSecret ||
    placeholder.test(jwtSecret)
  ) {
    throw new Error(
      'JWT_SECRET must be configured with a non-placeholder value of at least 32 characters in production'
    );
  }
}

export function validateProductionDatabaseUrl(databaseUrl: string | undefined): void {
  let url: URL;
  let password: string;
  try {
    url = new URL(databaseUrl || '');
    password = decodeURIComponent(url.password);
  } catch {
    throw new Error('DATABASE_URL must contain valid PostgreSQL credentials in production');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    !url.pathname.slice(1) ||
    placeholder.test(password)
  ) {
    throw new Error('DATABASE_URL must contain valid PostgreSQL credentials in production');
  }
  if (
    url.searchParams.getAll('sslmode').length !== 1 ||
    url.searchParams.get('sslmode') !== 'require' ||
    url.searchParams.getAll('sslaccept').length !== 1 ||
    url.searchParams.get('sslaccept') !== 'strict' ||
    url.searchParams.has('host')
  ) {
    throw new Error(
      'DATABASE_URL must require TLS and strict certificate validation in production'
    );
  }
}
