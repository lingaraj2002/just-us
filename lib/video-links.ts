export type VideoLink = {
  href: string;
  embed: string;
  portrait: boolean;
} & ({ provider: 'YouTube'; id: string } | { provider: 'Instagram' });

function startTime(value: string | null) {
  if (!value) return 0;
  if (/^\d{1,7}$/.test(value)) return Number(value);
  const match = /^(?:(\d{1,3})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s)?$/i.exec(value);
  if (!match) return 0;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

// Rebuild both URLs from an allowed provider and media ID. The pasted string
// is never used directly as an iframe source or fetched by our server.
export function parseVideoLink(input: string): VideoLink | null {
  const raw = input.trim();
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^www\./, '');
  const path = url.pathname.replace(/\/$/, '');

  if (host === 'instagram.com' || host === 'm.instagram.com' || host === 'instagr.am') {
    const match = /^\/(?:[\w.]{1,30}\/)?(reels?|p|tv)\/([\w-]{5,32})(?:\/embed(?:\/captioned)?)?$/.exec(path);
    if (!match) return null;
    const type = match[1] === 'reels' ? 'reel' : match[1];
    const href = 'https://www.instagram.com/' + type + '/' + match[2] + '/';
    return { provider: 'Instagram', href, embed: href + 'embed/', portrait: true };
  }

  let id: string | null | undefined;
  if (host === 'youtu.be') {
    id = path.slice(1);
  } else if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    id = path === '/watch' ? url.searchParams.get('v')
      : /^\/(?:shorts|embed|live|v)\/([\w-]+)$/.exec(path)?.[1];
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const start = startTime(url.searchParams.get('t') ?? url.searchParams.get('start') ?? url.hash.split('#t=')[1]);
  const portrait = path.startsWith('/shorts/');
  const href = portrait ? 'https://www.youtube.com/shorts/' + id : 'https://www.youtube.com/watch?v=' + id;
  return {
    provider: 'YouTube',
    id,
    href: href + (start ? (portrait ? '?' : '&') + 't=' + start : ''),
    embed: 'https://www.youtube-nocookie.com/embed/' + id + '?playsinline=1&enablejsapi=1' + (start ? '&start=' + start : ''),
    portrait,
  };
}
