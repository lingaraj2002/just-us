'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Pause, Play, Plus, Trash2 } from 'lucide-react';
import type { Moment } from '@/lib/moments';
import { parseVideoLink } from '@/lib/video-links';
import { date, Feedback, StatusContent } from './content';
import type { CardProps } from './content';

type Props = CardProps & {
  posts: Moment[];
  add: () => void;
  expand: (post: Moment) => void;
  modalOpen: boolean;
};

export function StatusCard({ posts, add, expand, modalOpen, ...props }: Props) {
  const card = useRef<HTMLElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [held, setHeld] = useState(false);
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [replyingTo, setReplyingTo] = useState('');
  const [visible, setVisible] = useState(false);
  const mine = posts[0].author_id === props.space.uid;
  const count = posts.length;
  const [cursor, setCursor] = useState(() => {
    const index = mine ? count - 1 : 0;
    return { id: posts[index].id, index };
  });
  // Polling can append or remove earlier slides. Follow the post, not its old index.
  const found = posts.findIndex(item => item.id === cursor.id);
  const index = found >= 0 ? found : Math.min(cursor.index, count - 1);
  const post = posts[index];
  if (found < 0 || cursor.index !== index) setCursor({ id: post.id, index });
  const link = post.videoUrl ? parseVideoLink(post.videoUrl) : null;
  const hasNext = index + 1 < count;
  const timed = !mine && hasNext && !link && post.kind !== 'video';
  const stopped = paused || replyingTo === post.id;
  const running = !held && !stopped && visible && !modalOpen && !props.busy;
  const seconds = Math.max(7, Math.ceil(post.text.length / 18));
  const start = Math.max(0, Math.min(index - 5, count - 12));

  useEffect(() => {
    let onScreen = false;
    function update() { setVisible(onScreen && !document.hidden); }
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    observer.observe(card.current!);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  function jump(position: number) {
    const target = (position + count) % count;
    setReplyingTo('');
    setCursor({ id: posts[target].id, index: target });
  }

  return (
    <article className="card card-status" ref={card} aria-label="Status" aria-roledescription="carousel"
      tabIndex={count > 1 ? 0 : undefined}
      onKeyDown={event => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLVideoElement) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          jump(index + (event.key === 'ArrowLeft' ? -1 : 1));
        }
      }}
      onFocusCapture={event => { if (event.target instanceof HTMLInputElement) setReplyingTo(post.id); }}
      onTouchStart={event => {
        if (event.touches.length !== 1 || (event.target as Element).closest('input, video, .feedback')) {
          touch.current = null;
          return;
        }
        const point = event.touches[0];
        touch.current = { x: point.clientX, y: point.clientY };
        setHeld(true);
      }}
      onTouchCancel={() => { setHeld(false); touch.current = null; }}
      onTouchEnd={event => {
        setHeld(false);
        const origin = touch.current;
        touch.current = null;
        if (!origin || count < 2) return;
        const point = event.changedTouches[0];
        const dx = point.clientX - origin.x;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(point.clientY - origin.y) * 1.5) {
          jump(index + (dx < 0 ? 1 : -1));
        }
      }}>
      <div className="card-header">
        <h2>Status</h2>
        <span className="status-count" aria-live="polite">{index + 1} / {count}</span>
        {mine && <>
          <button className="add-status" aria-label="Add status" onClick={add} disabled={props.busy}>
            <Plus size={16} strokeWidth={2.6} />Add
          </button>
          <button className="icon-button" aria-label="Delete status" disabled={props.busy}
            onClick={() => props.remove(post)}><Trash2 size={17} /></button>
        </>}
      </div>
      {count > 1 && <div className="segments" aria-label="Choose a status" role="group">
        {posts.slice(start, start + 12).map((item, i) => (
          <button key={item.id} aria-label={'Show status ' + (start + i + 1)}
            aria-current={item.id === post.id} data-past={start + i < index} onClick={() => jump(start + i)}>
            <span><i className={item.id === post.id && timed ? 'timed' : ''}
              style={{ animationDuration: seconds + 's', animationPlayState: running ? 'running' : 'paused' }}
              onAnimationEnd={() => { if (timed && item.id === post.id && running) jump(index + 1); }} /></span>
          </button>
        ))}
      </div>}
      <div key={post.id} className="status-slide" role="group" aria-roledescription="slide"
        aria-label={`Status ${index + 1} of ${count}`}
        onClickCapture={event => {
          const target = event.target as Element;
          if (count < 2 || !target.closest('.status-note, .media') || target.closest('.zoom svg') || !event.detail) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - bounds.left) / bounds.width;
          if (x < 0.24 || x > 0.76) {
            event.stopPropagation();
            jump(index + (x < 0.24 ? -1 : 1));
          }
        }}>
        <StatusContent post={post} link={link} expand={() => expand(post)} suspended={modalOpen}
          next={!mine && hasNext && running ? () => jump(index + 1) : undefined} />
        {post.kind !== 'text' && post.text && <p className="caption">{post.text}</p>}
      </div>
      <div className="status-nav">
        <time dateTime={post.created_at}>{date.format(new Date(post.created_at))}</time>
        {link && <a href={link.href} target="_blank" rel="noopener noreferrer" className="original-video"
          aria-label={'Open on ' + link.provider} title={'Open on ' + link.provider}><ExternalLink size={16} /></a>}
        {timed && <button aria-label={stopped ? 'Resume statuses' : 'Pause statuses'} onClick={() => {
          setReplyingTo('');
          setPaused(!stopped);
        }}>
          {stopped ? <Play size={16} /> : <Pause size={16} />}
        </button>}
        {count > 1 && <>
          <button aria-label="Previous status" onClick={() => jump(index - 1)}><ChevronLeft size={21} /></button>
          <button aria-label="Next status" onClick={() => jump(index + 1)}><ChevronRight size={21} /></button>
        </>}
      </div>
      <Feedback key={'reply-' + post.id} post={post} {...props} />
    </article>
  );
}
