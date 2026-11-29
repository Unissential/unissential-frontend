import { randomUUID } from 'crypto';
import { access, stat, writeFile } from 'fs/promises';
import { constants } from 'fs';
import path from 'path';

export async function assertEmailTransport(): Promise<void> {
  if (process.env.NODE_ENV === 'production' || process.env.EMAIL_TRANSPORT !== 'file') {
    throw new Error('Email delivery is not configured');
  }

  const outbox = process.env.EMAIL_OUTBOX_DIR;
  const clientUrl = process.env.CLIENT_URL;
  if (!outbox || !path.isAbsolute(outbox) || !clientUrl) {
    throw new Error('Local email transport is not configured');
  }
  if (!(await stat(outbox)).isDirectory()) throw new Error('Local email outbox is not a directory');
  await access(outbox, constants.W_OK);
}

export async function sendVerificationEmail(email: string, token: string): Promise<void> {
  await assertEmailTransport();
  const outbox = process.env.EMAIL_OUTBOX_DIR!;
  const verificationUrl = new URL('/verify-email', process.env.CLIENT_URL!);
  verificationUrl.searchParams.set('token', token);
  await writeFile(
    path.join(outbox, `${randomUUID()}.json`),
    JSON.stringify({ to: email, verificationUrl: verificationUrl.toString() }),
    { encoding: 'utf8', mode: 0o600, flag: 'wx' }
  );
}
