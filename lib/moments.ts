import { parseVideoLink } from './video-links';

export const hearts = ['blue', 'red'] as const;
export type HeartColor = typeof hearts[number];
export const names = { blue: 'Mrs', red: 'Mr' };
export const kinds = ['link', 'photo', 'video', 'text', 'message'] as const;
export type Kind = typeof kinds[number];
export type Box = 'status' | 'message';
export const labels = { status: 'Status', message: 'Message' };
export const emojis = ['❤️', '🥰', '😂', '🫂', '✨'];
export const passcodePattern = /^[0-9]{4}$/;
export const replyLimit = 600;
export type ReactionChange = { emoji: string | null } | { reply: string | null };

export type Moment = {
  id: string;
  kind: Kind;
  author_id: string;
  text: string;
  created_at: string;
  url?: string;
  videoUrl?: string;
  reactions: { user_id: string; emoji: string | null; reply: string | null }[];
};

export type Identity = {
  heart: HeartColor;
  uid: string;
  partnerId: string;
  partnerName: string;
  directUploads: boolean;
};

export type Draft = {
  kind: Kind;
  text: string;
  file: File | null;
  videoUrl: string;
};

export type Space = Identity & {
  load: () => Promise<Moment[]>;
  share: (item: Draft) => Promise<string>;
  react: (moment: Moment, change: ReactionChange) => Promise<void>;
  remove: (moment: Moment) => Promise<void>;
  endSession: () => Promise<void>;
};

export const media = {
  photo: { accept: ['image/jpeg', 'image/png', 'image/webp'], max: 3, formats: 'JPG, PNG or WebP' },
  video: { accept: ['video/mp4', 'video/webm', 'video/quicktime'], max: 10, formats: 'MP4, WebM or MOV' },
};

export const linkError = 'Paste a valid web link, YouTube video or Instagram post.';

// Only known video providers get a player. Other web links open on tap.
export function statusLink(value: string) {
  const raw = value.trim();
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw)) return null;
  const video = parseVideoLink(raw);
  if (video) return video.href;
  try {
    const url = new URL(/^[\w+.-]+:/.test(raw) ? raw : 'https://' + raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        !url.hostname.includes('.') || url.href.length > 2048) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function validate(kind: Kind, text: string, file: Pick<File, 'size' | 'type'> | null, videoUrl = '') {
  if (text.length > 600) return 'Please use 600 characters or fewer.';
  if (kind === 'link' || videoUrl) {
    if (file || (kind !== 'video' && kind !== 'link')) return 'Use one link or one file for your status.';
    if (!(kind === 'video' ? parseVideoLink(videoUrl) : statusLink(videoUrl))) return linkError;
    return;
  }
  if (kind === 'message' || kind === 'text') {
    if (file || !text.trim()) return kind === 'message' ? 'Write a message first.' : 'Write a status first.';
  } else {
    if (!file?.size) return 'Choose a ' + kind + ' first.';
    const { accept, max, formats } = media[kind];
    if (!accept.includes(file.type) || file.size > max * 1024 * 1024) {
      return 'Choose ' + formats + ' up to ' + max + ' MB.';
    }
  }
}

export function errorText(error: unknown) {
  if (error instanceof TypeError) return 'Couldn’t connect. Check your connection and try again.';
  return error && typeof error === 'object' && 'message' in error
    ? String(error.message) : 'Something went wrong. Please try again.';
}
