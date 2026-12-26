// Run locally, never during a Vercel build. The source database stays read-only.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const apply = process.argv.includes('--apply');
const source = new DatabaseSync(join(process.env.JUST_US_DATA_DIR || '.just-us', 'moments.sqlite'), { readOnly: true });
const table = 'just_us_moments';
const bucket = 'just-us-media';
const columns = new Set(source.prepare('pragma table_info(moments)').all().map(col => col.name));
const current = columns.has('archived') ? 'archived = 0'
  : 'rowid in (select max(rowid) from moments group by author_id, kind)';
const ids = source.prepare('select id, length(media) as bytes from moments where ' + current + ' order by rowid').all();
const read = source.prepare('select * from moments where id = ?');
console.log(ids.length, 'active posts,', ids.reduce((total, row) => total + (row.bytes ?? 0), 0), 'media bytes.');

function cloudId(id) {
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) return id;
  // Older local installations may use non-UUID identifiers.
  const hex = createHash('sha256').update('just-us-import:' + id).digest('hex');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20,32)].join('-');
}

async function migrate() {
  const url = new URL(process.env.SUPABASE_URL);
  if (url.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(url.hostname)) throw new Error('Use an HTTPS project URL.');
  const client = createClient(url.origin, process.env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const storage = client.storage.from(bucket);
  const { data: settings, error } = await client.storage.getBucket(bucket);
  if (error || !settings || settings.public) throw new Error('A private just-us-media bucket is required.');
  let added = 0;
  for (const row of ids) {
    const id = cloudId(row.id);
    const { data: exists } = await client.from(table).select('id,pending').eq('id', id).maybeSingle().throwOnError();
    if (exists?.pending) throw new Error('Unfinished upload with the same ID.');
    if (exists) continue;
    const post = read.get(row.id);
    const { author_id, kind, text, created_at, media } = post;
    if (!['red','blue'].includes(author_id)) throw new Error('Unknown author');
    if (media) {
      const path = author_id + '/' + id;
      const result = await storage.upload(path, media, { contentType: post.mime, cacheControl: '0', upsert: false });
      if (result.error) {
        // A retry after a partial import may find a previously uploaded object.
        const previous = await storage.download(path);
        if (previous.error || !Buffer.from(await previous.data.arrayBuffer()).equals(media)) throw result.error;
      }
    }
    await client.from(table).insert({
      id, author_id, kind, text, created_at, video_url: post.video_url || null,
      mime: media ? post.mime : null, bytes: media?.length ?? null,
      reply: post.reply ?? null, reaction: post.reaction ?? null,
    }).throwOnError();
    added++;
  }
  console.log('Imported', added, 'posts. Skipped', ids.length - added, 'existing IDs.');
}

try {
  if (apply) await migrate();
  else console.log('Dry run only. No connection to Supabase was made.');
} catch (error) {
  console.error('Import stopped. Check the project, schema, credentials and remaining space. Existing IDs are skipped on retry.',
    error.code ?? error.statusCode ?? error.name);
  process.exitCode = 1;
} finally {
  source.close();
}
