import { createHmac } from 'node:crypto';
import { accessSettings, useCloud } from './access';
import { database } from './cloud';
import type { HeartColor } from './moments';

// Only the single-process SQLite deployment uses in-memory sessions.
const sessions = new Map<string, { heart: HeartColor; expires: number }>();
const attempts = new Map<HeartColor, { count: number; until: number }>();

function digest(token: string) {
  const settings = accessSettings();
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (settings.error || !secret) throw new Error('Missing server credentials');
  // All cloud instances share this server secret. Changing either PIN also expires old sessions.
  return createHmac('sha256', secret).update('just-us:session:v1:')
    .update(settings.codes.red + settings.codes.blue + token).digest('hex');
}

export async function startSession(heart: HeartColor, correct: boolean, token: string, previous?: string) {
  if (useCloud()) {
    const { data } = await database().rpc('just_us_login', {
      p_heart: heart, p_ok: correct, p_token: digest(token), p_previous: previous ? digest(previous) : null,
    }).throwOnError();
    if (data !== 200 && data !== 401 && data !== 429) throw new Error('Unexpected login response');
    return data;
  }
  const now = Date.now();
  const limit = attempts.get(heart);
  const failures = limit && limit.until > now ? limit : { count: 0, until: now + 60000 };
  if (failures.count >= 6) return 429;
  if (!correct) {
    attempts.set(heart, { ...failures, count: failures.count + 1 });
    return 401;
  }
  attempts.delete(heart);
  for (const [id, session] of sessions) {
    if (session.expires <= now || id === previous) sessions.delete(id);
  }
  sessions.set(token, { heart, expires: now + 8 * 3600000 });
  return 200;
}

export async function sessionOwner(token: string | undefined): Promise<HeartColor | undefined> {
  if (!token) return;
  if (useCloud()) {
    const { data } = await database().from('just_us_sessions').select('heart')
      .eq('token_hash', digest(token)).gt('expires_at', new Date().toISOString()).maybeSingle().throwOnError();
    return data?.heart;
  }
  const session = sessions.get(token);
  if (session && session.expires > Date.now()) return session.heart;
}

export async function endSession(token: string) {
  if (useCloud()) {
    await database().from('just_us_sessions').delete().eq('token_hash', digest(token)).throwOnError();
  } else {
    sessions.delete(token);
  }
}
