'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { VideoLink } from '@/lib/video-links';

type Size = { aspectRatio: number } | { height: number };

async function youtubeRatio(id: string, signal: AbortSignal) {
  // The Shorts form of oEmbed preserves portrait dimensions even for watch links.
  const url = new URL('https://www.youtube.com/oembed');
  url.search = new URLSearchParams({
    url: 'https://www.youtube.com/shorts/' + id, format: 'json', maxwidth: '1920', maxheight: '1920',
  }).toString();
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) return;
  const { width, height } = await response.json();
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) return width / height;
}

export function VideoEmbed({ link, onEnded, suspended }: {
  link: VideoLink; onEnded?: () => void; suspended?: boolean;
}) {
  const ended = useEffectEvent(() => onEnded?.());
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState<Size>({ aspectRatio: link.portrait ? 9 / 16 : 16 / 9 });
  const origin = new URL(link.embed).origin;
  const id = link.provider === 'YouTube' ? link.id : null;
  const src = id ? link.embed + '&origin=' + encodeURIComponent(window.location.origin) : link.embed;

  useEffect(() => {
    // Keep the measured footprint but release the remote player while composing.
    if (suspended) return;
    const controller = new AbortController();
    const player = frame.current!;
    const box = player.parentElement!;
    const root = document.documentElement;
    let measured = false;
    if (id) {
      youtubeRatio(id, controller.signal).then(ratio => {
        if (!controller.signal.aborted && !measured && ratio) setSize({ aspectRatio: ratio });
      }).catch(() => {
        // Playback can still supply the dimensions when metadata is unavailable.
      });
    }

    function requestSize() {
      if (id) player.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), origin);
    }

    function clearScale() {
      root.classList.remove('scaled-embed');
      root.style.removeProperty('--frame-scale');
    }

    // Chromium device emulation can give a remote frame a smaller viewport
    // than its CSS box. Compare actual player measurements, never guess by DPR.
    function fitViewport(width: number) {
      if (!Number.isFinite(width) || width <= 0 || !player.clientWidth) return;
      const ratio = player.clientWidth / width;
      const scale = Math.abs(ratio - window.devicePixelRatio) < 0.02 ? window.devicePixelRatio : ratio;
      if (scale > 1.03 && scale <= 5) {
        root.style.setProperty('--frame-scale', String(scale));
        root.classList.add('scaled-embed');
      } else {
        clearScale();
      }
    }

    function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== player.contentWindow) return;
      let data = event.data;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch { return; }
      }
      if (!id && data?.type === 'MEASURE') {
        // Instagram measures its video and controls together on each width change.
        const height = data.details?.height;
        if (Number.isFinite(height) && height > 0 && height < 4096 && box.offsetHeight !== height) {
          setSize({ height });
        }
      } else if (id && (data?.event === 'initialDelivery' || data?.event === 'infoDelivery')) {
        if (data.info?.playerState === 0) ended();
        if (data.info?.size) fitViewport(data.info.size.width);
        const rect = data.info?.videoContentRect;
        if (!Number.isFinite(rect?.width) || !Number.isFinite(rect?.height) || rect.width <= 0 || rect.height <= 0) return;
        measured = true;
        const aspectRatio = rect.width / rect.height;
        // Ignore rounding changes from resizing the same player during playback.
        if (Math.abs(box.clientWidth / aspectRatio - box.clientHeight) > 1) setSize({ aspectRatio });
      }
    }

    window.addEventListener('message', receive);
    player.addEventListener('load', requestSize);
    window.addEventListener('resize', requestSize);
    return () => {
      window.removeEventListener('message', receive);
      player.removeEventListener('load', requestSize);
      window.removeEventListener('resize', requestSize);
      clearScale();
      controller.abort();
    };
  }, [id, origin, suspended]);

  return (
    <div className="player embed" style={size}>
      {!suspended && <iframe ref={frame} src={src} title={link.provider + ' video'}
        referrerPolicy="strict-origin-when-cross-origin" allowFullScreen
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen; web-share"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" />}
    </div>
  );
}
