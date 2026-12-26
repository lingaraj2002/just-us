import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Draft, HeartColor, ReactionChange } from './moments';

let connection: DatabaseSync | undefined;

// Open on first authenticated use, never during the Next.js build.
function database() {
  if (connection) return connection;
  const dir = process.env.JUST_US_DATA_DIR || join(process.cwd(), '.just-us');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'moments.sqlite'));
  db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
  try {
    const columns = new Set(db.prepare("SELECT name FROM pragma_table_info('moments')").all().map(row => row.name));
    const upgrade = columns.size > 0 && db.prepare('PRAGMA user_version').get()?.user_version === 0;
    // Older databases restrict kind to photo/video/message. Rebuild atomically
    // so existing attachments, IDs, replies and archive flags survive the change.
    if (upgrade) db.exec('ALTER TABLE moments RENAME TO moments_legacy');
    db.exec(`
      CREATE TABLE IF NOT EXISTS moments (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL CHECK (author_id IN ('blue', 'red')),
        kind TEXT NOT NULL CHECK (kind IN ('photo', 'video', 'link', 'text', 'message')),
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        mime TEXT,
        media BLOB,
        video_url TEXT,
        reaction TEXT,
        reply TEXT,
        archived INTEGER NOT NULL DEFAULT 0
      );
    `);
    if (upgrade) {
      const archived = columns.has('archived') ? 'archived'
        : 'rowid NOT IN (SELECT max(rowid) FROM moments_legacy GROUP BY author_id, kind)';
      db.exec(`
        INSERT INTO moments (id, author_id, kind, text, created_at, mime, media, video_url, reaction, reply, archived)
        SELECT id, author_id, kind, text, created_at, mime, media,
          ${columns.has('video_url') ? 'video_url' : 'NULL'}, reaction,
          ${columns.has('reply') ? 'reply' : 'NULL'}, ${archived}
        FROM moments_legacy ORDER BY rowid;
        DROP TABLE moments_legacy;
      `);
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS current_message ON moments(author_id)
        WHERE kind = 'message' AND archived = 0;
      PRAGMA user_version = 1;
      COMMIT;
    `);
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  connection = db;
  return db;
}

export function checkStorage() {
  database().prepare('SELECT id FROM moments LIMIT 1').get();
}

export function latest(viewer: HeartColor) {
  // Only read media bytes when a browser requests the individual photo or clip.
  const rows = database().prepare(`
    SELECT id, author_id, kind, text, created_at, reaction, reply, video_url
    FROM moments WHERE archived = 0 ORDER BY rowid
  `).all();
  return rows.map(({ reaction, reply, video_url, ...post }) => ({
    ...post,
    videoUrl: video_url ?? undefined,
    url: !video_url && (post.kind === 'video' || post.kind === 'photo')
      ? '/api/space?as=' + viewer + '&file=' + post.id : undefined,
    reactions: reaction || reply ? [{ user_id: post.author_id === 'blue' ? 'red' : 'blue', emoji: reaction, reply }] : [],
  }));
}

export function attachment(id: string) {
  const row = database().prepare('SELECT mime, media FROM moments WHERE id = ? AND archived = 0').get(id);
  if (row?.media instanceof Uint8Array && typeof row.mime === 'string') {
    return new Blob([Buffer.from(row.media)], { type: row.mime });
  }
}

export async function share(uid: HeartColor, { kind, text, file, videoUrl }: Draft) {
  const id = randomUUID();
  const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
  const result = database().prepare(`
    INSERT INTO moments (id, author_id, kind, text, created_at, mime, media, video_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(author_id) WHERE kind = 'message' AND archived = 0 DO NOTHING
  `).run(id, uid, kind, text, new Date().toISOString(), file?.type ?? null, bytes, videoUrl || null);
  return result.changes ? id : null;
}

// There are exactly two people, so only the other heart can set a reaction.
export function react(uid: HeartColor, id: string, change: ReactionChange) {
  if ('emoji' in change) {
    return database().prepare(`
      UPDATE moments SET reaction = ? WHERE id = ? AND author_id <> ? AND archived = 0 AND kind = 'message'
    `).run(change.emoji, id, uid).changes;
  }
  return database().prepare('UPDATE moments SET reply = ? WHERE id = ? AND author_id <> ? AND archived = 0')
    .run(change.reply, id, uid).changes;
}

export function remove(uid: HeartColor, id: string) {
  return database().prepare('DELETE FROM moments WHERE id = ? AND author_id = ? AND archived = 0').run(id, uid).changes;
}
