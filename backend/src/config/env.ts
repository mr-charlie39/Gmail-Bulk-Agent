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

    GOOGLE_CLIENT_ID: z.string().min(1, 'GOOGLE_CLIENT_ID is required'),
    GOOGLE_CLIENT_SECRET: z.string().min(1, 'GOOGLE_CLIENT_SECRET is required'),
    GOOGLE_REDIRECT_URI: z.string().default('http://localhost:5000/api/auth/google/callback'),
    GOOGLE_SCOPES: z
      .string()
      .default(
        'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile'
      ),

    PYTHON_PATH: z.string().default('python'),

    TOKEN_ENCRYPTION_KEY: z.string().min(32, 'TOKEN_ENCRYPTION_KEY must be at least 32 characters'),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),

    REDIS_HOST: z.string().default('localhost'),
    REDIS_PORT: z.string().default('6379'),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.FRONTEND_URL && !data.ALLOWED_ORIGINS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL or ALLOWED_ORIGINS must be set in production',
      });
    }
  })
  .transform((data) => ({
    ...data,
    FRONTEND_URL: data.FRONTEND_URL || 'http://localhost:5173',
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
