'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Image as Photo, Link2, Type, Upload, Video, X } from 'lucide-react';
import { errorText, labels, media, statusLink, validate } from '@/lib/moments';
import type { Box, Kind, Space } from '@/lib/moments';
import { parseVideoLink } from '@/lib/video-links';
import { LinkCard, VideoFile } from './content';
import { VideoEmbed } from './video-embed';

export function Dialog({ title, children, onClose, busy }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label={title}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={event => { if (event.target === dialog.current && !busy) onClose(); }}>
      <div className="dialog-body">
        <div className="dialog-heading">
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close" disabled={busy}><X size={22} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const sources = [
  { kind: 'link', label: 'Link', icon: Link2 },
  { kind: 'photo', label: 'Photo', icon: Photo },
  { kind: 'video', label: 'Video', icon: Video },
  { kind: 'text', label: 'Text', icon: Type },
] as const;

export function Composer({ space, box, onShared, onClose }: {
  space: Space; box: Box; onShared: (id: string) => void; onClose: () => void;
}) {
  const [kind, setKind] = useState<Kind>(box === 'message' ? 'message' : 'link');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const videoUrl = kind === 'link' ? url.trim() : '';
  const link = parseVideoLink(videoUrl);
  const href = statusLink(videoUrl);
  const upload = kind === 'photo' || kind === 'video';
  const text = kind === 'photo' && caption.trim() ? caption : kind === 'text' || kind === 'message' ? note : '';

  function pickFile(next: File) {
    const problem = validate(kind, '', next);
    setError(problem ?? '');
    setFile(problem ? null : next);
    setChecking(!problem);
  }

  function checkPreview(playable: boolean) {
    setChecking(false);
    if (!playable) {
      setFile(null);
      setError(kind === 'photo' ? 'This photo couldn’t open. Choose another image.'
        : 'This video couldn’t play. Choose another file or use a video link.');
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || checking) return;
    const problem = validate(kind, text, file, videoUrl);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      const id = await space.share({ kind, text, file, videoUrl });
      onShared(id);
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  }

  return (
    <Dialog title={'Add ' + labels[box].toLowerCase()} onClose={onClose} busy={busy}>
      <form noValidate onSubmit={submit}>
        <fieldset disabled={busy}>
          {box === 'status' && <div className="source-picker" role="group" aria-label="Status type">
            {sources.map(({ kind: option, label, icon: Icon }) => (
              <button key={option} type="button" aria-pressed={kind === option} onClick={() => {
                if (kind === option) return;
                setKind(option);
                setError('');
                setChecking(false);
                setFile(null);
              }}>
                <Icon size={19} aria-hidden="true" />{label}
              </button>
            ))}
          </div>}
          {kind === 'link' && <>
            <div className="link-field">
              <label>Link URL
                <input type="url" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
                  placeholder="Paste a link" value={url} maxLength={2048}
                  onChange={event => { setUrl(event.target.value); setError(''); }} />
              </label>
              {!href && !error && <small>YouTube videos and public Instagram posts play here. Other links open in a new tab.</small>}
            </div>
            {link ? <VideoEmbed key={link.embed} link={link} /> : href && <LinkCard href={href} />}
          </>}
          {upload && <Attachment key={kind} kind={kind} file={file} onPick={pickFile} onPreview={checkPreview} />}
          {kind === 'photo' && file && <label>Caption (optional)
            <textarea rows={2} maxLength={600} value={caption}
              placeholder="Add a caption…" onChange={event => setCaption(event.target.value)} />
          </label>}
          {(kind === 'message' || kind === 'text') && <label>
            {kind === 'message' ? 'Your message' : 'Status text'}
            <textarea rows={5} maxLength={600} value={note}
              placeholder={kind === 'message' ? 'Thinking of you…' : 'What’s on your mind?'}
              onChange={event => { setNote(event.target.value); setError(''); }} />
          </label>}
          {error && <p role="alert" className="error">{error}</p>}
        </fieldset>
        <button className="primary" type="submit" disabled={busy || (upload && (checking || !file))}>
          {busy ? 'Sending…' : 'Send to ' + space.partnerName}
        </button>
      </form>
    </Dialog>
  );
}

function Attachment({ kind, file, onPick, onPreview }: {
  kind: 'photo' | 'video'; file: File | null; onPick: (file: File) => void;
  onPreview: (playable: boolean) => void;
}) {
  const [preview, setPreview] = useState<{ file: File; src: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const src = URL.createObjectURL(file);
    setPreview({ file, src });
    return () => URL.revokeObjectURL(src);
  }, [file]);

  return (
    <div className="attachment">
      <input type="file" ref={input} hidden accept={media[kind].accept.join(',')}
        onChange={event => {
          const next = event.target.files?.[0];
          if (next) onPick(next);
          event.target.value = '';
        }} />
      {preview && preview.file === file ? <>
        {kind === 'photo' ? <img src={preview.src} alt="Status preview" onLoad={() => onPreview(true)} onError={() => onPreview(false)} /> : (
          <VideoFile src={preview.src} label="Status preview" onPreview={onPreview} />
        )}
        <button type="button" className="change-file" onClick={() => input.current?.click()}>
          Change {kind === 'photo' ? 'photo' : 'video'}
        </button>
      </> : (
        <button className="upload" type="button" onClick={() => input.current?.click()}>
          <Upload size={26} />
          <b>{kind === 'photo' ? 'Choose a photo' : 'Choose a video'}</b>
          <small>{media[kind].formats} · Up to {media[kind].max} MB</small>
        </button>
      )}
    </div>
  );
}
