import { z } from 'zod';

export const createRecipientSchema = z.object({
  email: z.string().email(),
  name: z.string().optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  company: z.string().optional(),
  website: z.string().optional(),
  jobTitle: z.string().optional(),
  category: z.string().optional(),
  customData: z.record(z.any()).optional(),
});

export const batchRecipientSchema = z.object({
  recipients: z.array(createRecipientSchema),
});

export const updateRecipientSchema = z.object({
  name: z.string().trim().max(200).nullable().optional(),
  company: z.string().trim().max(200).nullable().optional(),
  website: z.string().trim().max(300).nullable().optional(),
  category: z.string().trim().max(100).optional(),
});
