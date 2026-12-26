import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { accessSettings, matchesSecret, useCloud } from '@/lib/access';
import { emojis, hearts, kinds, media, names, passcodePattern, replyLimit, statusLink, validate } from '@/lib/moments';
import type { HeartColor, Kind, ReactionChange } from '@/lib/moments';
import * as cloud from '@/lib/cloud';
import { endSession, sessionOwner, startSession } from '@/lib/sessions';

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const denied = () => fail('Your session has ended. Please unlock again.', 401);
const cookie = 'just-us-session';
const cookiePath = '/api/space';
async function storage() {
  return useCloud() ? cloud : import('@/lib/store');
}

function guarded(handler: (request: NextRequest) => Promise<Response>) {
  return async (request: NextRequest) => {
    try {
      return await handler(request);
    } catch (error) {
      // Keep request data, database details and signed URLs out of public errors.
      console.error('Space request failed', request.method, error instanceof Error ? error.name : 'StorageError');
      return fail('Shared storage is unavailable. Please try again.', 503);
    }
  };
}

export const POST = guarded(async request => {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return fail('Expected JSON.');
  const body = await request.json().catch(() => null);
  const heart: HeartColor = body?.heart;
  const passcode = body?.passcode;
  if (!hearts.includes(heart) || typeof passcode !== 'string' || !passcodePattern.test(passcode)) {
    return fail('Choose your heart and enter your 4-digit passcode.');
  }

  const access = accessSettings();
  if (access.error) return fail(access.error, 503);
  if (access.key && !matchesSecret(body.linkKey, access.key)) {
    return fail('Open the full private link to sign in.', 403);
  }
  const token = randomUUID();
  const status = await startSession(heart, matchesSecret(passcode, access.codes[heart]),
    token, request.cookies.get(cookie)?.value);
  if (status === 429) return fail('Too many tries. Please wait a minute.', 429);
  if (status !== 200) return fail('That passcode doesn’t match this heart. Try again.', 401);
  const partnerId = heart === 'blue' ? 'red' : 'blue';
  const response = NextResponse.json({ heart, uid: heart, partnerId, partnerName: names[partnerId], directUploads: useCloud() },
    { headers: { 'Cache-Control': 'private, no-store' } });
  response.cookies.set(cookie, token, {
    httpOnly: true, sameSite: 'strict', secure: !!access.key || request.nextUrl.protocol === 'https:', path: cookiePath,
  });
  return response;
});

// The query parameter only guards against stale tabs. Identity comes from the session.
async function viewer(request: NextRequest) {
  const heart = await sessionOwner(request.cookies.get(cookie)?.value);
  if (heart === request.nextUrl.searchParams.get('as')) return heart;
}

export const GET = guarded(async request => {
  const uid = await viewer(request);
  if (!uid) return denied();
  const store = await storage();
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  const id = request.nextUrl.searchParams.get('file');
  if (id) {
    const file = await store.attachment(id);
    if (typeof file === 'string') {
      return new Response(null, { status: 307, headers: { ...headers, Location: file, 'Referrer-Policy': 'no-referrer' } });
    }
    if (!file) return fail('This moment was removed.', 404);
    // Mobile players may request only a byte range to probe duration or seek.
    const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('range') ?? '');
    if (range && (range[1] || range[2])) {
      const suffix = !range[1];
      const start = suffix ? Math.max(0, file.size - Number(range[2])) : Number(range[1]);
      const end = !suffix && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
      if (start > end) return new Response(null, {
        status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + file.size },
      });
      return new Response(file.slice(start, end + 1, file.type), {
        status: 206,
        headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
          'Content-Range': 'bytes ' + start + '-' + end + '/' + file.size },
      });
    }
    return new Response(file, {
      headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': String(file.size) },
    });
  }
  return NextResponse.json(await store.latest(uid), { headers });
});

export const PUT = guarded(async request => {
  const uid = await viewer(request);
  if (!uid) return denied();
  if (useCloud() && request.headers.get('content-type')?.startsWith('application/json')) {
    const body = await request.json().catch(() => null);
    if (body?.action === 'publish' && cloud.validId(body.id)) {
      if (!await cloud.publish(uid, body.id)) return fail('Could not verify this upload. Choose the file again.');
      return NextResponse.json({ id: body.id }, { status: 201 });
    }
    if (body?.action !== 'prepare' || !['photo', 'video'].includes(body.kind) ||
        typeof body.text !== 'string' || typeof body.type !== 'string' ||
        !Number.isSafeInteger(body.size) || body.size <= 0) return fail('Invalid upload.');
    const error = validate(body.kind, body.text, { type: body.type, size: body.size });
    if (error) return fail(error);
    const upload = await cloud.prepare(uid, body.kind, body.text, body.type, body.size);
    return NextResponse.json(upload, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const limit = (media.video.max + 1) * 1024 * 1024;
  if (Number(request.headers.get('content-length')) > limit) return fail('File too large.', 413);
  const form = await request.formData().catch(() => null);
  if (!form) return fail('Couldn’t read the upload. Try again.');
  const kind = form.get('kind') as Kind;
  const rawText = form.get('text') ?? '';
  const file = form.get('file');
  const videoUrl = form.get('videoUrl') ?? '';
  if (!kinds.includes(kind) || form.getAll('kind').length !== 1 || form.getAll('file').length > 1 ||
      typeof rawText !== 'string' || typeof file === 'string' || typeof videoUrl !== 'string') {
    return fail('Invalid moment.');
  }
  // Multipart forms encode textarea line breaks as CRLF. Match the original input.
  const text = rawText.replace(/\r\n/g, '\n');
  const error = validate(kind, text, file, videoUrl);
  if (error) return fail(error);
  if (useCloud() && file) return fail('Use a signed upload for this file.');
  const store = await storage();
  const id = await store.share(uid, { kind, text, file, videoUrl: statusLink(videoUrl) ?? '' });
  if (!id) return fail('Delete your current message first.', 409);
  return NextResponse.json({ id }, { status: 201 });
});

export const PATCH = guarded(async request => {
  const uid = await viewer(request);
  if (!uid) return denied();
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string') return fail('Invalid moment.');
  let change: ReactionChange;
  if (body.reply === undefined && (body.emoji === null || emojis.includes(body.emoji))) {
    change = { emoji: body.emoji };
  } else if (body.emoji === undefined && (body.reply === null ||
      (typeof body.reply === 'string' && body.reply.trim() && body.reply.length <= replyLimit))) {
    change = { reply: body.reply };
  } else {
    return fail('Invalid reaction.');
  }
  const store = await storage();
  if (!await store.react(uid, body.id, change)) return fail('Cannot react to this moment.');
  return new Response(null, { status: 204 });
});

export const DELETE = guarded(async request => {
  const uid = await viewer(request);
  if (!uid) return denied();
  const id = request.nextUrl.searchParams.get('id');
  if (id) {
    const store = await storage();
    if (!await store.remove(uid, id)) return fail('Cannot remove this moment.', 403);
    return new Response(null, { status: 204 });
  }

  await endSession(request.cookies.get(cookie)!.value);
  // A late pagehide response must not clear a newer login's cookie.
  return new Response(null, { status: 204 });
});
