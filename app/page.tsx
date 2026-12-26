'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Check, ChevronRight, Delete, Heart, LoaderCircle } from 'lucide-react';
import { errorText, hearts, names, passcodePattern } from '@/lib/moments';
import type { HeartColor, Space } from '@/lib/moments';
import { unlock } from '@/lib/space';
import { Feed } from './feed';

export default function Home() {
  const [space, setSpace] = useState<Space | null>(null);
  useEffect(() => {
    if (!space) return;
    // A restored page can keep its React state in the browser's back/forward cache.
    function leave() {
      setSpace(null);
      void space?.endSession().catch(() => {});
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) setSpace(null);
    }
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
    };
  }, [space]);
  return space ? <Feed space={space} onLock={() => setSpace(null)} /> : <Login onOpen={setSpace} />;
}

function Login({ onOpen }: { onOpen: (space: Space) => void }) {
  const [heart, setHeart] = useState<HeartColor | null>(null);
  const [passcode, setPasscode] = useState('');
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  function updateCode(value: string, position: number) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPasscode(digits);
    setCursor(Math.min(digits.length, position));
    setError('');
  }

  function pressKey(digit: string) {
    const field = input.current;
    if (!field || busy) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    if (digit && start === end && field.value.length === field.maxLength) return;
    // An empty string is backspace. A selected digit can also be replaced in place.
    const from = !digit && start === end ? Math.max(0, start - 1) : start;
    field.setRangeText(digit, from, end, 'end');
    updateCode(field.value, from + digit.length);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!heart) return setError('Choose a heart first.');
    if (!passcodePattern.test(passcode)) {
      input.current?.focus();
      return setError('Enter your 4-digit passcode.');
    }
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      onOpen(await unlock(heart, passcode));
    } catch (error) {
      setError(errorText(error));
      setPasscode('');
      requestAnimationFrame(() => input.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="gate">
      <div className="twinkles" aria-hidden="true"><i /><i /><i /><i /></div>
      <form className="login" onSubmit={submit} autoComplete="off" noValidate
        onKeyDown={event => {
          if (busy || event.target === input.current || event.ctrlKey || event.metaKey || event.altKey) return;
          if (!/^[0-9]$/.test(event.key) && event.key !== 'Backspace') return;
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
          pressKey(event.key === 'Backspace' ? '' : event.key);
        }}>
        <h1 className="wordmark">Just Us<Heart fill="currentColor" aria-hidden="true" /></h1>
        <fieldset disabled={busy}>
          <legend>Choose your's</legend>
          <div className="choices">
            {hearts.map(color => (
              <label key={color} className={'choice ' + color}>
                <input type="radio" name="heart" required value={color} checked={heart === color}
                  onChange={() => {
                    setHeart(color);
                    setError('');
                    if (heart) setPasscode('');
                  }} />
                <span className="jewel" aria-hidden="true" />
                <span className="choice-name">
                  {heart === color && <Check size={16} strokeWidth={3} aria-hidden="true" />}
                  {names[color]}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="passcode">
          <input id="passcode" ref={input} aria-label="Passcode" autoComplete="off" inputMode="none" pattern="[0-9]{4}"
            aria-description="Enter four digits, then press the arrow to unlock."
            aria-describedby={error ? 'login-error' : undefined}
            type="password" value={passcode} disabled={busy} required maxLength={4}
            onChange={({ currentTarget }) => updateCode(currentTarget.value, currentTarget.selectionStart ?? 4)}
            onSelect={({ currentTarget }) => setCursor(currentTarget.selectionStart ?? 0)}
            onClick={event => {
              const field = event.currentTarget;
              const rect = field.getBoundingClientRect();
              const index = Math.floor(4 * (event.clientX - rect.left) / rect.width);
              if (index >= 0 && index < field.value.length) field.setSelectionRange(index, index + 1);
              else field.setSelectionRange(field.value.length, field.value.length);
            }}
            onPaste={event => {
              const code = event.clipboardData.getData('text').trim();
              if (!passcodePattern.test(code)) return;
              event.preventDefault();
              updateCode(code, 4);
              requestAnimationFrame(() => input.current?.setSelectionRange(4, 4));
            }} />
          <span className="pin-dots" aria-hidden="true">
            {[0, 1, 2, 3].map(index => (
              <span key={index} data-filled={index < passcode.length}
                data-active={index === Math.min(cursor, passcode.length, 3)} />
            ))}
          </span>
          <span className="digit-count" role="status">{passcode.length} of 4 digits entered</span>
        </div>
        <p id="login-error" className="error" role="alert">{error}</p>
        <fieldset className="keypad" aria-label="Number pad" disabled={busy}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(digit => (
            <button type="button" key={digit} onClick={() => pressKey(digit)}>{digit}</button>
          ))}
          <button type="button" className="erase-key" aria-label="Delete digit" disabled={!passcode}
            onClick={() => pressKey('')}>
            <Delete aria-hidden="true" />
          </button>
          <button type="button" onClick={() => pressKey('0')}>0</button>
          <button type="submit" className="unlock-key" aria-label={busy ? 'Unlocking…' : 'Unlock our space'}>
            {busy ? <LoaderCircle className="spinner" /> : <ChevronRight strokeWidth={2.4} />}
          </button>
        </fieldset>
      </form>
      <p className="tagline"><Heart size={14} fill="currentColor" aria-hidden="true" /> Just the two of us</p>
    </main>
  );
}
