import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { Draft, HeartColor, Kind, Moment, ReactionChange } from './moments';

type Post = {
  id: string; author_id: HeartColor; kind: Kind; text: string; created_at: string; position: number;
  mime: string | null; bytes: number | null; pending: boolean; video_url: string | null;
  reaction: string | null; reply: string | null;
};
type Table<Row> = { Row: Row; Insert: Partial<Row>; Update: Partial<Row>; Relationships: [] };
type Database = { public: {
  Tables: {
    just_us_moments: Table<Post>;
    just_us_sessions: Table<{ token_hash: string; heart: HeartColor; expires_at: string }>;
  };
  Views: Record<never, never>;
  Functions: {
    just_us_login: {
      Args: { p_heart: HeartColor; p_ok: boolean; p_token: string; p_previous: string | null };
      Returns: number;
    };
  };
} };

const table = 'just_us_moments';
const bucket = 'just-us-media';
const pageSize = 500;
let client: ReturnType<typeof createClient<Database>> | undefined;

// This module is used only by Node route handlers. No database key reaches the browser.
export function database() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error('Missing Supabase settings');
  const endpoint = new URL(url);
  const local = ['127.0.0.1', 'localhost'].includes(endpoint.hostname) && process.env.VERCEL !== '1';
  if ((!local && endpoint.protocol !== 'https:') || endpoint.origin + '/' !== endpoint.href) {
    throw new Error('Invalid Supabase project URL');
  }
  client = createClient<Database>(endpoint.origin, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
  });
  return client;
}

const media = () => database().storage.from(bucket);
const objectName = (heart: HeartColor, id: string) => heart + '/' + id;
export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);

export async function checkStorage() {
  await database().from(table).select('id').limit(1).throwOnError();
  const result = await database().storage.getBucket(bucket);
  if (result.error || result.data.public) throw new Error('Private bucket unavailable');
}

export async function latest(viewer: HeartColor): Promise<Moment[]> {
  const posts: Moment[] = [];
  for (let start = 0; ; start += pageSize) {
    const { data } = await database().from(table)
      .select('id,author_id,kind,text,created_at,video_url,mime,reaction,reply')
      .eq('pending', false).order('created_at').order('position')
      .range(start, start + pageSize - 1).throwOnError();
    for (const { reaction, reply, video_url, mime, ...row } of data) {
      posts.push({
        ...row,
        videoUrl: video_url ?? undefined,
        url: mime ? '/api/space?as=' + viewer + '&file=' + row.id : undefined,
        reactions: reaction || reply ? [{
          user_id: row.author_id === 'blue' ? 'red' : 'blue', emoji: reaction, reply,
        }] : [],
      });
    }
    if (data.length < pageSize) return posts;
  }
}

export async function attachment(id: string) {
  if (!validId(id)) return;
  const { data } = await database().from(table).select('author_id,mime')
    .eq('id', id).eq('pending', false).maybeSingle().throwOnError();
  if (!data?.mime) return;
  const signed = await media().createSignedUrl(objectName(data.author_id, id), 900);
  if (signed.error) throw signed.error;
  return signed.data.signedUrl;
}

export async function share(uid: HeartColor, { kind, text, videoUrl }: Draft) {
  const id = randomUUID();
  const { error } = await database().from(table).insert({
    id, author_id: uid, kind, text, video_url: videoUrl || null,
  });
  if (error?.code === '23505' && kind === 'message') return null;
  if (error) throw error;
  return id;
}

// Expired upload grants can leave unconfirmed files behind after a tab closes.
// Wait longer than the two-hour grant lifetime and clean a bounded batch on the next upload.
async function purgeAbandoned(uid: HeartColor) {
  const cutoff = new Date(Date.now() - 3 * 3600000).toISOString();
  const { data } = await database().from(table).select('id').eq('author_id', uid)
    .eq('pending', true).lt('created_at', cutoff).limit(20).throwOnError();
  if (!data.length) return;
  const ids = data.map(row => row.id);
  const result = await media().remove(ids.map(id => objectName(uid, id)));
  if (result.error) throw result.error;
  await database().from(table).delete().eq('author_id', uid).eq('pending', true).in('id', ids).throwOnError();
}

export async function prepare(uid: HeartColor, kind: 'photo' | 'video', text: string, type: string, size: number) {
  await purgeAbandoned(uid);
  const id = randomUUID();
  const signed = await media().createSignedUploadUrl(objectName(uid, id));
  if (signed.error) throw signed.error;
  await database().from(table).insert({
    id, author_id: uid, kind, text, mime: type, bytes: size, pending: true,
  }).throwOnError();
  return { id, uploadUrl: signed.data.signedUrl };
}

export async function publish(uid: HeartColor, id: string) {
  const { data: row } = await database().from(table).select('mime,bytes,pending,created_at')
    .eq('id', id).eq('author_id', uid).maybeSingle().throwOnError();
  if (!row?.mime) return false;
  if (!row.pending) return true;
  if (Date.parse(row.created_at) < Date.now() - 2 * 3600000) return false;
  const { data, error } = await media().info(objectName(uid, id));
  if (error || !data) return false;
  const size = data.size ?? data.metadata?.size;
  const mime = data.contentType ?? data.metadata?.mimetype;
  if (Number(size) !== row.bytes || mime !== row.mime) return false;
  const { data: active } = await database().from(table)
    .update({ pending: false, created_at: new Date().toISOString() })
    .eq('id', id).eq('author_id', uid).eq('pending', true).select('id').maybeSingle().throwOnError();
  return !!active;
}

export async function react(uid: HeartColor, id: string, change: ReactionChange) {
  if (!validId(id)) return false;
  const updates = 'emoji' in change ? { reaction: change.emoji } : { reply: change.reply };
  let query = database().from(table).update(updates).eq('id', id).neq('author_id', uid).eq('pending', false);
  if ('emoji' in change) query = query.eq('kind', 'message');
  const { data } = await query.select('id').maybeSingle().throwOnError();
  return !!data;
}

export async function remove(uid: HeartColor, id: string) {
  if (!validId(id)) return false;
  const { data } = await database().from(table).select('mime')
    .eq('id', id).eq('author_id', uid).eq('pending', false).maybeSingle().throwOnError();
  if (!data) return false;
  if (data.mime) {
    const result = await media().remove([objectName(uid, id)]);
    if (result.error) throw result.error;
  }
  await database().from(table).delete().eq('id', id).eq('author_id', uid).throwOnError();
  return true;
}
