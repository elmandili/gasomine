import { z } from 'zod';
export const id = z.string().min(1).max(100);
export const text = z.string().trim().max(4000);
export const reason = z
  .string()
  .trim()
  .min(3, 'Please provide an explanation (at least 3 characters).')
  .max(4000);
export const decimalInput = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, 'Enter a positive decimal value.')
  .max(24);
export const isoDate = z
  .string()
  .max(50)
  .regex(
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/,
    'Enter an ISO date or timestamp with a timezone.',
  )
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(value)) &&
      new Date(`${value.slice(0, 10)}T12:00:00Z`).toISOString().slice(0, 10) === value.slice(0, 10),
    'Enter a valid calendar date.',
  );
export const paymentMethod = z.enum(['CASH', 'CARD', 'CREDIT', 'OTHER']);
export const priority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
