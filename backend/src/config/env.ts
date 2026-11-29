import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z
  .object({
    PORT: z.string().default('5000'),
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    FRONTEND_URL: z.string().optional(),
    ALLOWED_ORIGINS: z.string().optional(),
    PUBLIC_APP_URL: z.string().optional(),
    PUBLIC_API_URL: z.string().optional(),
    SERVE_STATIC: z.enum(['true', 'false']).optional(),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    QUEUE_DATABASE_URL: z.string().optional(),

    PYTHON_PATH: z.string().default('python'),

    TOKEN_ENCRYPTION_KEY: z.string().min(32, 'TOKEN_ENCRYPTION_KEY must be at least 32 characters'),
    TOKEN_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
    TOKEN_ENCRYPTION_KEY_PREVIOUS: z.string().min(32).optional(),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    UNSUBSCRIBE_TOKEN_SECRET: z.string().optional(),

    IMAP_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(120),

    ATTACHMENTS_ENABLED: z.enum(['true', 'false']).optional().default('false'),
    SUPABASE_URL: z.string().optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
    SUPABASE_STORAGE_BUCKET: z.string().optional().default('email-attachments'),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.FRONTEND_URL && !data.ALLOWED_ORIGINS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL or ALLOWED_ORIGINS must be set in production',
      });
    }
    if (
      data.NODE_ENV === 'production' &&
      (!data.UNSUBSCRIBE_TOKEN_SECRET || data.UNSUBSCRIBE_TOKEN_SECRET.length < 16)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['UNSUBSCRIBE_TOKEN_SECRET'],
        message: 'UNSUBSCRIBE_TOKEN_SECRET (at least 16 characters) is required in production',
      });
    }
  })
  .transform((data) => ({
    ...data,
    FRONTEND_URL: data.FRONTEND_URL || 'http://localhost:5173',
    PUBLIC_API_URL: data.PUBLIC_API_URL || `http://localhost:${data.PORT}`,
    PUBLIC_APP_URL: data.PUBLIC_APP_URL || data.FRONTEND_URL || 'http://localhost:5173',
    UNSUBSCRIBE_TOKEN_SECRET:
      data.UNSUBSCRIBE_TOKEN_SECRET && data.UNSUBSCRIBE_TOKEN_SECRET.length >= 16
        ? data.UNSUBSCRIBE_TOKEN_SECRET
        : `${data.JWT_SECRET}_dev_unsubscribe_fallback`,
  }));

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: NodeJS.ProcessEnv): AppEnv {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const missingOrInvalid = parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid environment configuration: ${missingOrInvalid.join('; ')}`);
  }
  return parsed.data;
}

export function getAllowedOrigins(appEnv: Pick<AppEnv, 'FRONTEND_URL' | 'ALLOWED_ORIGINS'>): string[] {
  const configured = (appEnv.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return Array.from(new Set([appEnv.FRONTEND_URL, ...configured].filter(Boolean)));
}

let envInstance: AppEnv;
try {
  envInstance = parseEnv(process.env);
} catch (err: any) {
  console.error(err.message);
  process.exit(1);
}

export const env = envInstance;
