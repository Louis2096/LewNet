import { z, type ZodType } from 'zod';
import { badRequest, zodDetails } from './errors';

// German validation messages
z.config(z.locales.de());

export function parse<T extends ZodType>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('Bitte prüfen Sie Ihre Eingaben.', zodDetails(r.error));
  return r.data;
}

/** Common schema helpers */
export const zId = z.coerce.number().int().positive();
export const zOptId = z
  .union([z.coerce.number().int().positive(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v === undefined ? (v === undefined ? undefined : null) : v));
export const zNullableId = z
  .union([z.number().int().positive(), z.null()])
  .optional();
export const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT erwartet')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Ungültiges Datum');
export const zOptDate = z
  .union([zDate, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));
export const zOptText = (max = 255) =>
  z
    .union([z.string().max(max), z.null()])
    .optional()
    .transform((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v));
export const zText = (max = 255) => z.string().trim().min(1).max(max);
export const zEmail = z.string().trim().toLowerCase().pipe(z.email('Ungültige E-Mail-Adresse')).pipe(z.string().max(255));
export const zOptEmail = z
  .union([z.literal(''), z.null(), zEmail])
  .optional()
  .transform((v) => (v === '' ? null : v));
export const zTags = z
  .array(z.string().trim().min(1).max(50))
  .max(30)
  .optional()
  .transform((v) => (v ? [...new Set(v)] : v));

export const zPage = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
  q: z.string().trim().max(200).optional(),
  sort: z.string().max(50).optional(),
  dir: z.enum(['asc', 'desc']).default('asc'),
});
