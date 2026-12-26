import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`);
const schema = readFileSync(new URL('../supabase/just-us.sql', import.meta.url), 'utf8');
await db.exec(schema);
await db.exec(schema);
assert.equal((await db.query("select public from storage.buckets where id='just-us-media'")).rows[0].public, false);
const login = async (ok, token = 'x', previous = null) => (await db.query(
  "select just_us_login('red', $1, $2, $3) as status", [ok, token.repeat(64), previous?.repeat(64) ?? null]
)).rows[0].status;
for (const role of ['anon', 'authenticated']) {
  await db.exec('set role ' + role);
  for (const table of ['moments', 'sessions', 'attempts']) {
    await assert.rejects(db.query('select * from just_us_' + table), /permission denied/);
  }
  await assert.rejects(login(true), /permission denied/);
  await db.exec('reset role');
}
await db.exec('set role service_role');
for (let i = 0; i < 6; i++) assert.equal(await login(false), 401);
assert.equal(await login(true), 429);
await db.exec("update just_us_attempts set reset_at = now() - interval '2 minutes'");
assert.equal(await login(true), 200);
assert.equal(await login(true, 'y', 'x'), 200);
assert.deepEqual((await db.query('select token_hash from just_us_sessions')).rows, [{ token_hash: 'y'.repeat(64) }]);
await db.exec("insert into just_us_moments(author_id,kind,text) values ('red','message','one'), ('blue','text','a'), ('blue','text','b')");
await assert.rejects(db.exec("insert into just_us_moments(author_id,kind,text) values ('red','message','two')"), /unique/);
await assert.rejects(db.exec("insert into just_us_moments(author_id,kind,mime,bytes) values ('red','photo','image/png',4000000)"), /check constraint/);
await db.close();
console.log('PASS: schema rerun, private bucket, restricted roles, throttling, session replacement and data constraints.');
