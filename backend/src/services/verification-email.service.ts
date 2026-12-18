import { randomUUID } from 'crypto';
import { access, stat, writeFile } from 'fs/promises';
import { constants } from 'fs';
import path from 'path';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { createTransport } from 'nodemailer';

interface FileEmailConfig {
  type: 'file';
  outbox: string;
  clientUrl: string;
}

interface SmtpEmailConfig {
  type: 'smtp';
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  clientUrl: string;
}

interface SesEmailConfig {
  type: 'ses';
  region: string;
  configurationSet?: string;
  from: string;
  clientUrl: string;
}

type EmailConfig = FileEmailConfig | SmtpEmailConfig | SesEmailConfig;

let sesClient: SESv2Client | undefined;

function getClientUrl(): string {
  const configuredUrl = process.env.CLIENT_URL;
  if (!configuredUrl) throw new Error('Email link origin is not configured');

  let url: URL;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error('Email link origin is invalid');
  }
  if (
    url.origin !== configuredUrl ||
    (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')
  ) {
    throw new Error('Email link origin is invalid');
  }
  return configuredUrl;
}

async function getEmailConfig(): Promise<EmailConfig> {
  const clientUrl = getClientUrl();
  const transport = process.env.EMAIL_TRANSPORT;

  if (transport === 'file') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('File email transport is disabled in production');
    }

    const outbox = process.env.EMAIL_OUTBOX_DIR;
    if (!outbox || !path.isAbsolute(outbox)) {
      throw new Error('Local email transport is not configured');
    }
    const directory = await stat(outbox);
    if (!directory.isDirectory()) throw new Error('Local email outbox is not a directory');
    await access(outbox, constants.W_OK);
    return { type: 'file', outbox, clientUrl };
  }

  if (transport === 'ses') {
    const region = process.env.AWS_REGION?.trim();
    const from = process.env.EMAIL_FROM?.trim();
    const configurationSet = process.env.SES_CONFIGURATION_SET?.trim();
    if (
      !region ||
      !/^[a-z]{2}(?:-gov)?-[a-z]+-\d$/.test(region) ||
      !from ||
      /[\r\n]/.test(from) ||
      !/^[^\s@]+@[^\s@]+$/.test(from) ||
      (configurationSet !== undefined &&
        configurationSet !== '' &&
        !/^[\w.-]{1,64}$/.test(configurationSet))
    ) {
      throw new Error('SES email configuration is incomplete or invalid');
    }

    return {
      type: 'ses',
      region,
      configurationSet: configurationSet || undefined,
      from,
      clientUrl,
    };
  }

  if (transport !== 'smtp') throw new Error('Email delivery is not configured');

  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || '587');
  const secureValue = process.env.SMTP_SECURE;
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;
  const from = process.env.EMAIL_FROM?.trim();
  if (
    !host ||
    !/^[a-zA-Z0-9.-]+$/.test(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (secureValue !== undefined && secureValue !== 'true' && secureValue !== 'false') ||
    !user ||
    !password ||
    !from ||
    /[\r\n]/.test(from) ||
    !/^[^\s@]+@[^\s@]+$/.test(from.replace(/^.*<([^<>]+)>$/, '$1'))
  ) {
    throw new Error('SMTP email configuration is incomplete or invalid');
  }

  return {
    type: 'smtp',
    host,
    port,
    secure: secureValue === undefined ? port === 465 : secureValue === 'true',
    user,
    password,
    from,
    clientUrl,
  };
}

export async function assertEmailTransport(): Promise<void> {
  await getEmailConfig();
}

export async function sendVerificationEmail(email: string, token: string): Promise<void> {
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || /[\r\n]/.test(email)) {
    throw new Error('Invalid email recipient');
  }
  const config = await getEmailConfig();
  const verificationUrl = new URL('/verify-email', config.clientUrl);
  verificationUrl.searchParams.set('token', token);
  const link = verificationUrl.toString();
  const subject = 'Verify your Unissential account';
  const text = [
    'Welcome to Unissential.',
    '',
    `Verify your email address: ${link}`,
    '',
    'This link expires in 24 hours. If you did not create an account, you can ignore this message.',
  ].join('\n');
  const htmlLink = link.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
      })[character] ?? '&#39;'
  );
  const html = [
    '<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:Arial,sans-serif;color:#1f2937">',
    '<main style="max-width:560px;margin:32px auto;padding:32px;background:#fff;border:1px solid #e5e7eb;border-radius:12px">',
    '<p style="color:#4f46e5;font-weight:700">UNISSENTIAL</p>',
    '<h1 style="font-size:24px">Verify your email address</h1>',
    '<p>Welcome to Unissential. Confirm your email to finish creating your account.</p>',
    `<p style="margin:28px 0"><a href="${htmlLink}" style="display:inline-block;padding:12px 20px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px">Verify email</a></p>`,
    '<p>This link expires in 24 hours. If you did not create an account, you can ignore this message.</p>',
    '</main></body></html>',
  ].join('');

  if (config.type === 'file') {
    await writeFile(
      path.join(config.outbox, `${randomUUID()}.json`),
      JSON.stringify({ to: email, verificationUrl: link, subject, text, html }),
      { encoding: 'utf8', mode: 0o600, flag: 'wx' }
    );
    return;
  }

  if (config.type === 'ses') {
    if (!sesClient) sesClient = new SESv2Client({ region: config.region });
    await sesClient.send(
      new SendEmailCommand({
        FromEmailAddress: config.from,
        ...(config.configurationSet ? { ConfigurationSetName: config.configurationSet } : {}),
        Destination: { ToAddresses: [email] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: {
              Text: { Data: text, Charset: 'UTF-8' },
              Html: { Data: html, Charset: 'UTF-8' },
            },
          },
        },
      })
    );
    return;
  }

  const transporter = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  try {
    await transporter.sendMail({ from: config.from, to: email, subject, text, html });
  } finally {
    transporter.close();
  }
}
