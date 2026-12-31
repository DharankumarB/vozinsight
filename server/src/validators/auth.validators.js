import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80, 'Name must be 80 characters or fewer.'),
  email: z.string().trim().email('Enter a valid email address.').max(254).transform((value) => value.toLowerCase()),
  password: z.string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.')
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be 72 bytes or fewer.')
    .regex(/[a-z]/, 'Password must contain a lowercase letter.')
    .regex(/[A-Z]/, 'Password must contain an uppercase letter.')
    .regex(/[0-9]/, 'Password must contain a number.'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254).transform((value) => value.toLowerCase()),
  password: z.string()
    .min(1, 'Password is required.')
    .max(128)
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be 72 bytes or fewer.'),
});

/**
 * The body the browser posts after Google's own script has produced an ID token.
 *
 * The token is validated only as a non-empty string. Its authenticity cannot be
 * decided from its shape — `verifyGoogleIdToken` is the only component that can —
 * so keeping this minimal means a change to Google's token format shows up as a
 * verification failure with a clear cause, not as a confusing 400 here.
 */
export const googleAuthSchema = z.object({
  idToken: z.string().trim().min(1, 'A Google credential is required.').max(5000),
});
