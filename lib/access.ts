import { timingSafeEqual } from 'node:crypto';
import { passcodePattern } from './moments';

export function useCloud() {
  return process.env.VERCEL === '1' || process.env.JUST_US_CLOUD === '1' ||
    !!(process.env.SUPABASE_URL || process.env.SUPABASE_SECRET_KEY);
}

// The public deployment requires the private link in addition to either PIN.
// Keep both secrets in the server environment, including during image builds.
export function accessSettings() {
  const blue = process.env.BLUE_HEART_PASSCODE;
  const red = process.env.RED_HEART_PASSCODE;
  const key = process.env.JUST_US_LINK_KEY || undefined;
  if (!blue || !red || !passcodePattern.test(blue) || !passcodePattern.test(red) || blue === red) {
    return { error: 'Set two different 4-digit passcodes in the server environment.' } as const;
  }
  if ((useCloud() || process.env.JUST_US_HOSTED === '1' || key !== undefined) && !/^[a-f0-9]{64}$/.test(key ?? '')) {
    return { error: 'The private link is not configured on the server.' } as const;
  }
  return { codes: { blue, red }, key } as const;
}

export function matchesSecret(actual: unknown, expected: string) {
  if (typeof actual !== 'string' || actual.length !== expected.length) return false;
  const bytes = Buffer.from(actual);
  const secret = Buffer.from(expected);
  return bytes.length === secret.length && timingSafeEqual(bytes, secret);
}
