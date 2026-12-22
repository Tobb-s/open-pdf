'use client';

import { useState } from 'react';
import SignaturePad from '@/components/studio/SignaturePad';
import { useI18n } from '@/lib/i18n/context';
import { SIGNATURE_STYLES, imageAppearance, pngUrl, typedAppearance, type SignatureStyle } from '@/lib/sign/appearance';
import { signCopy } from '@/lib/sign/copy';
import type { SignatureAppearance } from '@/lib/sign/contracts';
import { imageKind } from '@/lib/stamp';
import SignatureLibrary from './SignatureLibrary';

export interface SignatureDetails {
  clarification: string;
  identity: string;
  role: string;
  date: boolean;
}
const input = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';

export default function SignatureEditor({ appearance, onChoose, details, onDetails }: {
  appearance: SignatureAppearance | null;
  onChoose: (value: SignatureAppearance | null) => void;
  details: SignatureDetails;
  onDetails: (value: SignatureDetails) => void;
}) {
  const { locale, t } = useI18n();
  const c = signCopy[locale];
  const [signer, setSigner] = useState('');
  const [method, setMethod] = useState<SignatureAppearance['method']>('typed');
  const [style, setStyle] = useState<SignatureStyle>('classic');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function choose(value: SignatureAppearance) {
    setSigner(value.signer);
    setMethod(value.method);
    setError('');
    onChoose(value);
  }

  async function fromImage(source: File | Uint8Array, type: 'drawn' | 'image') {
    if (!signer.trim()) return;
    setError('');
    setBusy(true);
    try {
      if (source instanceof File && source.size > 10 * 1024 * 1024) throw new Error();
      const bytes = source instanceof File ? new Uint8Array(await source.arrayBuffer()) : source;
      if (!imageKind(bytes)) throw new Error();
      choose(await imageAppearance(bytes, signer.trim(), type));
    } catch { setError(c.badImage); }
    finally { setBusy(false); }
  }

  return <aside className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4 text-sm shadow-sm">
    <h2 className="text-lg font-semibold">{c.signature}</h2>
    {appearance ? <div className="space-y-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="max-h-28 w-full rounded-lg border border-indigo-100 bg-indigo-50/50 object-contain" src={pngUrl(appearance.png)} alt={appearance.signer} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-indigo-700">{c.readySignature}</p>
        <button type="button" className="underline" onClick={() => onChoose(null)}>{c.change}</button>
      </div>
    </div> : <fieldset disabled={busy} className="space-y-3">
      <label className="block">{t.studio.signatureSigner}
        <input className={input} value={signer} maxLength={120} onChange={event => setSigner(event.target.value)} />
      </label>
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1">
        {([['typed', t.studio.signatureTyped], ['drawn', t.studio.signatureDrawn], ['image', t.studio.signatureImage]] as const).map(([value, label]) =>
          <button type="button" key={value} aria-pressed={method === value} className={`rounded p-2 text-xs font-medium ${method === value ? 'bg-white shadow-sm' : 'text-gray-600'}`}
            onClick={() => { setMethod(value); setError(''); }}>{label}</button>
        )}
      </div>
      {method === 'typed' && <>
        <label className="block">{c.style}
          <select value={style} className={input} onChange={event => setStyle(event.target.value as SignatureStyle)}>
            {SIGNATURE_STYLES.map(key => <option key={key} value={key}>{c.styles[key]}</option>)}
          </select>
        </label>
        <button type="button" disabled={!signer.trim()} onClick={() => choose(typedAppearance(signer.trim(), style))}
          className="w-full rounded-lg bg-indigo-600 px-3 py-2 font-medium text-white disabled:opacity-40">{c.use}</button>
      </>}
      {signer.trim() && method === 'drawn' && <SignaturePad clearLabel={t.studio.signatureClear}
        useLabel={c.use} padLabel={t.studio.signaturePad} onCreate={bytes => void fromImage(bytes, 'drawn')} />}
      {signer.trim() && method === 'image' && <label className="block">{t.studio.signatureChooseImage}
        <input className={input} type="file" accept="image/png,image/jpeg" onChange={event => { const file = event.target.files?.[0]; if (file) void fromImage(file, 'image'); }} />
      </label>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </fieldset>}
    <details className="rounded-xl border border-gray-200 p-3">
      <summary className="cursor-pointer font-medium">{c.optional}</summary>
      <div className="mt-3 space-y-2">
        {(['clarification', 'identity', 'role'] as const).map(key => <label key={key} className="block">{c[key]}
          <input className={input} value={details[key]} maxLength={key === 'identity' ? 32 : 100}
            onChange={event => onDetails({ ...details, [key]: event.target.value })} />
        </label>)}
        <label className="flex items-center gap-2"><input type="checkbox" checked={details.date}
          onChange={event => onDetails({ ...details, date: event.target.checked })} />{c.date}</label>
      </div>
    </details>
    <SignatureLibrary appearance={appearance} onChoose={choose} />
  </aside>;
}
