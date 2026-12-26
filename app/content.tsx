'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Link2, Maximize2, Pencil, Play, Plus, Send, Trash2, X } from 'lucide-react';
import { labels, replyLimit, statusLink } from '@/lib/moments';
import type { Box, Moment, Space } from '@/lib/moments';
import type { VideoLink } from '@/lib/video-links';
import { VideoEmbed } from './video-embed';

export const date = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function EmptyCard({ kind, add }: { kind: Box; add: () => void }) {
  const action = 'Add ' + labels[kind].toLowerCase();
  return (
    <article className={'card card-' + kind} aria-label={labels[kind]}>
      <div className="card-header">
        <h2>{labels[kind]}</h2>
      </div>
      <button type="button" className="add-item" onClick={add}>
        <span className="add-icon" aria-hidden="true"><Plus size={26} strokeWidth={2.4} /></span>
        {action}
      </button>
    </article>
  );
}

function Reply({ kind, saved, busy, save }: {
  kind: Box; saved?: string | null; busy: boolean; save: (reply: string | null) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (saved && draft === null) {
    return (
      <div className="sent-reply">
        <p>{saved}</p>
        <button aria-label="Edit reply" disabled={busy} onClick={() => setDraft(saved)}><Pencil size={16} /></button>
        <button aria-label="Remove reply" disabled={busy} onClick={() => save(null)}><X size={18} /></button>
      </div>
    );
  }
  return (
    <form className="reply" onSubmit={async event => {
      event.preventDefault();
      if (draft?.trim() && !busy && await save(draft)) setDraft(null);
    }}>
      <input aria-label={'Reply to ' + kind} placeholder={'Reply to this ' + kind + '…'}
        autoComplete="off" autoFocus={!!saved} maxLength={replyLimit} value={draft ?? ''}
        readOnly={busy} onChange={event => setDraft(event.target.value)} />
      {saved && <button type="button" aria-label="Cancel edit" onClick={() => setDraft(null)}><X size={17} /></button>}
      <button className="send-reply" aria-label="Send reply" disabled={busy || !draft?.trim()}>
        <Send size={17} />
      </button>
    </form>
  );
}

export function VideoFile({ src, label, onPreview, onEnded, suspended }: {
  src: string; label: string; onPreview?: (playable: boolean) => void; onEnded?: () => void; suspended?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (suspended) video.current?.pause();
  }, [suspended]);

  function fail() {
    if (onPreview) return onPreview(false);
    setPaused(true);
    setFailed(true);
  }

  async function play() {
    const player = video.current;
    if (!player) return;
    try {
      await player.play();
    } catch {
      // A pause or a source change can interrupt play without a media error.
      if (player === video.current && player.error) fail();
    }
  }

  if (failed) return (
    <p className="error" role="alert">
      This video couldn’t play. <button type="button" onClick={() => setFailed(false)}>Retry</button>
    </p>
  );
  return (
    <div className="player">
      <video ref={video} controls playsInline src={src} preload="metadata"
        aria-label={label} onError={fail} onEnded={onEnded}
        onLoadedMetadata={event => onPreview?.(event.currentTarget.videoWidth > 0)}
        onPlay={() => setPaused(false)} onPause={() => setPaused(true)} />
      {paused && <button type="button" className="play" aria-label="Play video" onClick={play}>
        <Play size={24} fill="currentColor" />
      </button>}
    </div>
  );
}

export function LinkCard({ href }: { href: string }) {
  return (
    <a className="link-card" href={href} target="_blank" rel="noopener noreferrer">
      <Link2 size={25} aria-hidden="true" />
      <strong>{new URL(href).hostname}</strong>
      <span>{href}</span>
      <b>Open link <ExternalLink size={15} aria-hidden="true" /></b>
    </a>
  );
}

export function StatusContent({ post, link, expand, next, suspended }: {
  post: Moment; link: VideoLink | null; expand: () => void; next?: () => void; suspended: boolean;
}) {
  if (post.kind === 'text') return (
    <div className="status-note"><p>{post.text}</p></div>
  );
  if (link) return <VideoEmbed link={link} onEnded={next} suspended={suspended} />;
  const href = post.videoUrl && statusLink(post.videoUrl);
  if (href) return <LinkCard href={href} />;
  if (!post.url) return <p className="error">Media unavailable.</p>;
  if (post.kind === 'video') return (
    <VideoFile src={post.url} label={post.text || 'Shared video'} onEnded={next} suspended={suspended} />
  );
  return (
    <div className="media">
      <button className="zoom" onClick={expand} aria-label="View status photo">
        <img src={post.url} alt={post.text || 'Status photo'} />
        <Maximize2 size={16} />
      </button>
    </div>
  );
}

export type CardProps = {
  space: Space; busy: boolean;
  reply: (post: Moment, text: string | null) => Promise<boolean>;
  remove: (post: Moment) => void;
};

export function Feedback({ post, space, busy, reply }: Omit<CardProps, 'remove'> & { post: Moment }) {
  const mine = post.author_id === space.uid;
  const saved = post.reactions.find(r => r.user_id === (mine ? space.partnerId : space.uid))?.reply;
  const kind = post.kind === 'message' ? 'message' : 'status';
  if (mine) return saved && (
    <div className="response">
      <strong>{space.partnerName}</strong>
      <p>{saved}</p>
    </div>
  );
  return (
    <div className="feedback">
      <Reply kind={kind} saved={saved} busy={busy} save={text => reply(post, text)} />
    </div>
  );
}

export function MessageCard({ post, ...props }: CardProps & { post: Moment }) {
  return (
    <article className="card card-message" aria-label="Message">
      <div className="card-header">
        <h2>Message</h2>
        <time dateTime={post.created_at}>{date.format(new Date(post.created_at))}</time>
        {post.author_id === props.space.uid && <button className="icon-button" aria-label="Delete message"
          disabled={props.busy} onClick={() => props.remove(post)}><Trash2 size={17} /></button>}
      </div>
      <div className="letter"><p>{post.text}</p></div>
      <Feedback post={post} {...props} />
    </article>
  );
}
