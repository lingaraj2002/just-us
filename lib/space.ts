import type { HeartColor, Identity, Space } from './moments';

export class SessionExpired extends Error {}

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch('/api/space' + path, { cache: 'no-store', ...options });
  if (!response.ok) {
    if (path && response.status === 401) throw new SessionExpired();
    const result = await response.json().catch(() => null);
    throw new Error(result?.error ?? 'Couldn’t open your space. Please try again.');
  }
  return response;
}

export async function unlock(heart: HeartColor, passcode: string): Promise<Space> {
  // The link fragment stays out of request URLs and is sent only on login.
  const fragment = window.location.hash.slice(1);
  const linkKey = /^[a-f0-9]{64}$/.test(fragment) ? fragment : undefined;
  const response = await api('', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ heart, passcode, linkKey }),
  });
  const person: Identity = await response.json();
  const path = '?as=' + person.heart;
  return {
    ...person,
    load: async () => (await api(path)).json(),
    async share({ kind, text, file, videoUrl }) {
      if (file && person.directUploads) {
        // Vercel only receives file metadata. The signed URL authorizes one private object.
        const start = await api(path, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'prepare', kind, text, type: file.type, size: file.size }),
        });
        const { id, uploadUrl } = await start.json();
        const upload = await fetch(uploadUrl, {
          method: 'PUT', credentials: 'omit', referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': file.type, 'Cache-Control': 'max-age=0' }, body: file,
        });
        if (!upload.ok) throw new Error('Upload failed. Please try again.');
        await api(path, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'publish', id }),
        });
        return id;
      }
      const body = new FormData();
      body.set('kind', kind);
      body.set('text', text);
      if (file) body.set('file', file);
      if (videoUrl) body.set('videoUrl', videoUrl);
      const response = await api(path, { method: 'PUT', body });
      return (await response.json()).id;
    },
    async react({ id }, change) {
      await api(path, { method: 'PATCH', body: JSON.stringify({ id, ...change }) });
    },
    async remove({ id }) {
      await api(path + '&id=' + id, { method: 'DELETE' });
    },
    async endSession() {
      await api(path, { method: 'DELETE', keepalive: true });
    },
  };
}
