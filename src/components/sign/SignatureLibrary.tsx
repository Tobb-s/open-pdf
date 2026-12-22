'use client';

import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n/context';
import { signCopy } from '@/lib/sign/copy';
import type { SavedSignature, SignatureAppearance } from '@/lib/sign/contracts';

const path = '/api/account/signatures';

export default function SignatureLibrary({ appearance, onChoose }: {
  appearance: SignatureAppearance | null;
  onChoose: (value: SignatureAppearance) => void;
}) {
  const { locale } = useI18n();
  const c = signCopy[locale];
  const [signatures, setSignatures] = useState<SavedSignature[] | null>(null);
  const [guest, setGuest] = useState(false);
  const [message, setMessage] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(path, { signal, cache: 'no-store' });
      if (signal?.aborted) return;
      if (response.status === 401) {
        setGuest(true);
        setSignatures(null);
      } else if (response.ok) {
        const rows: SavedSignature[] = await response.json();
        if (!signal?.aborted) {
          setGuest(false);
          setSignatures(rows);
        }
      } else throw new Error();
    } catch { if (!signal?.aborted) setMessage(c.accountError); }
  }, [c.accountError]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => refresh(controller.signal));
    return () => controller.abort();
  }, [refresh]);

  async function change(action: 'save' | 'delete' | 'choose', id?: string) {
    setBusy(true);
    setMessage('');
    try {
      const response = action === 'choose'
        ? await fetch(`${path}?id=${encodeURIComponent(id!)}`, { cache: 'no-store' })
        : await fetch(path, {
          method: action === 'save' ? 'POST' : 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'save' ? { ...appearance, label: label.trim() } : { id }),
        });
      if (response.status === 401) {
        setGuest(true);
        setSignatures(null);
        return;
      }
      if (response.status === 409) { setMessage(c.limit); return; }
      if (!response.ok) throw new Error();
      if (action === 'choose') {
        onChoose(await response.json() as SignatureAppearance);
        return;
      }
      if (action === 'save') {
        const saved = await response.json() as SavedSignature;
        setSignatures(rows => [...(rows ?? []), saved]);
        setLabel('');
        setMessage(c.saved);
      } else {
        setSignatures(rows => rows?.filter(row => row.id !== id) ?? []);
        setMessage(c.deleted);
      }
    } catch { setMessage(c.accountError); }
    finally { setBusy(false); }
  }

  return <details className="rounded-xl border border-gray-200 p-3">
    <summary className="cursor-pointer font-medium">{c.library}</summary>
    <div className="mt-3 space-y-3">
      {guest && <a className="text-indigo-700 underline" href={`/auth/login?returnTo=%2F${locale}%2Fsign&ui_locales=${locale}`}>{c.login}</a>}
      {signatures?.length === 0 && <p className="text-gray-600">{c.noSaved}</p>}
      {signatures?.map(row => <div key={row.id} className="flex items-center gap-2">
        <button type="button" className="min-w-0 flex-1 truncate rounded border border-gray-300 px-2 py-1 text-left hover:bg-gray-50" disabled={busy} onClick={() => void change('choose', row.id)}>{row.label}</button>
        <button type="button" className="rounded px-2 py-1 text-gray-600 hover:bg-gray-100" aria-label={`${c.remove} ${row.label}`} disabled={busy} onClick={() => void change('delete', row.id)}>{c.remove}</button>
      </div>)}
      {signatures && appearance && <form className="space-y-2" onSubmit={event => { event.preventDefault(); void change('save'); }}>
        <label className="block">{c.label}<input className="mt-1 block w-full rounded border border-gray-300 px-2 py-1" value={label} maxLength={80} onChange={event => setLabel(event.target.value)} required /></label>
        <p className="text-xs text-gray-600">{c.saveNote}</p>
        <button type="submit" className="rounded border border-indigo-200 px-3 py-2 text-indigo-700 disabled:opacity-50" disabled={busy || !label.trim()}>{c.save}</button>
      </form>}
      {message && <p role="status">{message}</p>}
      {!guest && !signatures && message && <button type="button" onClick={() => void refresh()} className="underline">{c.retry}</button>}
    </div>
  </details>;
}
