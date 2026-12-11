// src/config/env.ts
// Type-safe environment variables with Zod validation

import { z } from 'zod';

const envSchema = z.object({
  // Public variables (exposed to browser)
  NEXT_PUBLIC_APP_NAME: z.string().default('Unissential'),
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:5000/api'),
  NEXT_PUBLIC_AWS_REGION: z.string().default('us-east-1'),
  NEXT_PUBLIC_AWS_S3_BUCKET: z.string().default('unissential-uploads-dev'),

  // Feature flags
  NEXT_PUBLIC_ENABLE_MARKETPLACE: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  NEXT_PUBLIC_ENABLE_CHAT: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  NEXT_PUBLIC_ENABLE_LEASING: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
});

export const env = envSchema.parse({
  NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_AWS_REGION: process.env.NEXT_PUBLIC_AWS_REGION,
  NEXT_PUBLIC_AWS_S3_BUCKET: process.env.NEXT_PUBLIC_AWS_S3_BUCKET,
  NEXT_PUBLIC_ENABLE_MARKETPLACE: process.env.NEXT_PUBLIC_ENABLE_MARKETPLACE,
  NEXT_PUBLIC_ENABLE_CHAT: process.env.NEXT_PUBLIC_ENABLE_CHAT,
  NEXT_PUBLIC_ENABLE_LEASING: process.env.NEXT_PUBLIC_ENABLE_LEASING,
});

// Re-export for easier usage
export const config = {
  app: {
    name: env.NEXT_PUBLIC_APP_NAME,
    url: env.NEXT_PUBLIC_APP_URL,
  },
  api: {
    baseUrl: env.NEXT_PUBLIC_API_URL,
  },
  aws: {
    region: env.NEXT_PUBLIC_AWS_REGION,
    s3Bucket: env.NEXT_PUBLIC_AWS_S3_BUCKET,
  },
  features: {
    marketplace: env.NEXT_PUBLIC_ENABLE_MARKETPLACE,
    chat: env.NEXT_PUBLIC_ENABLE_CHAT,
    leasing: env.NEXT_PUBLIC_ENABLE_LEASING,
  },
} as const;
