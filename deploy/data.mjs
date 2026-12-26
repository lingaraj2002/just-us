// Run on the host for a local export, or inside the app container on the VM.
import { backup, DatabaseSync } from 'node:sqlite';
import { createReadStream, createWriteStream, existsSync, linkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

const dir = process.env.JUST_US_DATA_DIR || '.just-us';
const database = join(dir, 'moments.sqlite');
const temporary = join(dir, '.transfer-' + randomUUID() + '.sqlite');
const [, , command, file] = process.argv;
process.umask(0o077);

function check(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Damaged SQLite database.');
    db.prepare('SELECT id, author_id, kind, text, created_at, media FROM moments LIMIT 1').get();
  } finally {
    db.close();
  }
}

try {
  if (command === 'backup') {
    const source = new DatabaseSync(database, { readOnly: true });
    try {
      await backup(source, temporary);
    } finally {
      source.close();
    }
    check(temporary);
    if (!file && process.stdout.isTTY) throw new Error('Provide a backup filename or redirect output.');
    await pipeline(createReadStream(temporary), file ? createWriteStream(file, { flags: 'wx' }) : process.stdout);
  } else if (command === 'restore') {
    if (existsSync(database)) throw new Error('Restore requires a fresh volume. Existing database left intact.');
    await pipeline(file ? createReadStream(file) : process.stdin, createWriteStream(temporary, { flags: 'wx' }));
    check(temporary);
    // Do not overwrite an existing database, even if another process just started.
    linkSync(temporary, database);
  } else {
    throw new Error('Use backup or restore with a filename or a pipe.');
  }
} finally {
  if (existsSync(temporary)) unlinkSync(temporary);
}
