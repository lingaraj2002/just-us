'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Heart } from 'lucide-react';
import { errorText } from '@/lib/moments';
import type { Box, Moment, Space } from '@/lib/moments';
import { SessionExpired } from '@/lib/space';
import { EmptyCard, MessageCard } from './content';
import { Composer, Dialog } from './overlays';
import { StatusCard } from './status';

const tabs = ['partner', 'mine'] as const;
type Tab = typeof tabs[number];

function SpaceTabs({ space, tab, onSelect }: { space: Space; tab: Tab; onSelect: (tab: Tab) => void }) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  function navigate(event: KeyboardEvent, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    onSelect(tabs[next]);
    buttons.current[next]?.focus();
  }

  return (
    <div className="tabs" role="tablist" aria-label="Shared moments">
      {tabs.map((item, index) => (
        <button key={item} role="tab" id={'tab-' + item} aria-controls={'panel-' + item}
          aria-selected={tab === item} tabIndex={tab === item ? 0 : -1}
          ref={button => { buttons.current[index] = button; }}
          onClick={() => onSelect(item)} onKeyDown={event => navigate(event, index)}>
          <span aria-hidden="true" className={'jewel ' + (item === 'mine' ? space.heart : space.partnerId)} />
          {item === 'mine' ? 'My space' : 'From ' + space.partnerName}
        </button>
      ))}
    </div>
  );
}

function EmptySpace({ space }: { space: Space }) {
  return (
    <div className="empty-space">
      <div className="envelope" aria-hidden="true">
        <svg viewBox="0 0 220 180" fill="none">
          <path d="M33 83 99 34q11-8 22 0l66 49v78H33Z" fill="#ffbad1" stroke="#e1799b" strokeWidth="3" strokeLinejoin="round"/>
          <path d="M44 85 110 43 176 85 110 134Z" fill="#f39bbb"/>
          <path d="M17 48q1 11 11 12-10 1-11 12-1-11-11-12 10-1 11-12M184 15q1 13 13 14-12 1-13 14-1-13-13-14 12-1 13-14" fill="#f59ab6"/>
          <circle cx="49" cy="31" r="3" fill="#ffc079"/><circle cx="209" cy="71" r="4" fill="#ffc079"/>
        </svg>
        <span className={'jewel ' + space.partnerId} />
        <svg viewBox="0 0 220 180" fill="none" stroke="#e1799b" strokeWidth="3" strokeLinejoin="round">
          <path d="M33 83 110 127 187 83v72q0 9-10 9H43q-10 0-10-9Z" fill="#ffe3eb"/>
          <path d="M35 160 99 117q11-7 22 0l64 43q-3 4-8 4H43q-5 0-8-4Z" fill="#fff5f7"/>
          <path d="M110 149c-18-10-8-20 0-12 8-8 18 2 0 12" fill="#f16692" stroke="none"/>
        </svg>
      </div>
      <p>Nothing from {space.partnerName} yet.</p>
    </div>
  );
}

export function Feed({ space, onLock }: { space: Space; onLock: () => void }) {
  const [posts, setPosts] = useState<Moment[] | null>(null);
  const [tab, setTab] = useState<Tab>('partner');
  const [composing, setComposing] = useState<Box | null>(null);
  const [lastAdded, setLastAdded] = useState('');
  const [photoId, setPhotoId] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const mine = tab === 'mine';
  const author = mine ? space.uid : space.partnerId;
  const visible = posts?.filter(item => item.author_id === author);
  const statuses = visible?.filter(post => post.kind !== 'message') ?? [];
  const message = visible?.find(post => post.kind === 'message');
  const expanded = statuses.find(post => post.id === photoId);

  const refresh = useCallback(async () => {
    const version = ++revision.current;
    try {
      const rows = await space.load();
      if (version !== revision.current) return;
      setPosts(rows);
      setLoadError('');
    } catch (error) {
      if (version !== revision.current) return;
      if (error instanceof SessionExpired) return onLock();
      setLoadError(errorText(error));
    }
  }, [space, onLock]);

  useEffect(() => {
    void refresh();
    function update() {
      if (!document.hidden) void refresh();
    }
    const timer = window.setInterval(update, 4000);
    document.addEventListener('visibilitychange', update);
    return () => {
      revision.current++;
      document.removeEventListener('visibilitychange', update);
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function updatePost(action: () => Promise<void>) {
    if (busy) return false;
    setBusy(true);
    try {
      await action();
      await refresh();
      return true;
    } catch (error) {
      if (error instanceof SessionExpired) onLock();
      else setNotice(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function remove(post: Moment) {
    const box = post.kind === 'message' ? 'message' : 'status';
    if (window.confirm('Delete this ' + box + ' from your shared space?')) {
      void updatePost(() => space.remove(post));
    }
  }

  function reply(post: Moment, text: string | null) {
    return updatePost(() => space.react(post, { reply: text }));
  }

  async function shared(id: string) {
    await refresh();
    if (composing === 'status') setLastAdded(id);
    setComposing(null);
    setNotice('Sent to ' + space.partnerName);
  }

  const cardProps = { space, busy, remove, reply };
  const newStatus = mine && statuses.some(post => post.id === lastAdded) ? lastAdded : '';

  return (
    <div className="feed">
      <header>
        <h1 className="wordmark">Just Us<Heart fill="currentColor" aria-hidden="true" /></h1>
        <SpaceTabs space={space} tab={tab} onSelect={setTab} />
      </header>
      <main>
        {loadError && <p className="error" role="alert">{loadError} <button onClick={refresh}>Retry</button></p>}
        {tabs.map(item => (
          <section key={item} role="tabpanel" id={'panel-' + item} aria-labelledby={'tab-' + item}
            hidden={tab !== item} tabIndex={0}>
            {tab === item && (
              !visible ? (!loadError && <p role="status">Opening your moments…</p>)
              : !mine && visible.length === 0 ? <EmptySpace space={space} />
              : <div className="cards">
                {statuses.length > 0
                  ? <StatusCard key={newStatus} posts={statuses} {...cardProps}
                      add={() => setComposing('status')} expand={post => setPhotoId(post.id)}
                      modalOpen={!!(composing || expanded)} />
                  : mine && <EmptyCard kind="status" add={() => setComposing('status')} />}
                {message
                  ? <MessageCard key={message.id} post={message} {...cardProps} />
                  : mine && <EmptyCard kind="message" add={() => setComposing('message')} />}
              </div>
            )}
          </section>
        ))}
        {notice && <p className="toast" role="status">{notice}</p>}
      </main>
      {composing && <Composer space={space} box={composing}
        onShared={shared} onClose={() => setComposing(null)} />}
      {expanded && <Dialog title="Status photo" onClose={() => setPhotoId('')}>
        <img className="expanded" src={expanded.url} alt={expanded.text || 'Status photo'} />
      </Dialog>}
    </div>
  );
}
