'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, FileUp, Loader2 } from 'lucide-react';
import type { PageViewport } from 'pdfjs-dist';
import Navbar from '@/components/Navbar';
import OfficeCanvas from '@/components/OfficeCanvas';
import FileDropzone, { PDF_FILES } from '@/components/FileDropzone';
import DocumentPreview, { type Position } from '@/components/sign/DocumentPreview';
import SignatureEditor, { type SignatureDetails } from '@/components/sign/SignatureEditor';
import { useI18n } from '@/lib/i18n/context';
import { describeError } from '@/lib/errors';
import { derivedFileName, downloadBlob, formatBytes } from '@/lib/files';
import { assertFileSize, MAX_BATCH_OUTPUT_BYTES } from '@/lib/limits';
import { composeStamp } from '@/lib/sign/appearance';
import { signCopy } from '@/lib/sign/copy';
import type { SignatureAppearance } from '@/lib/sign/contracts';
import { base64Bytes, exportSignedPdf, openSignablePdf, placedDimensions, SignedInputError, type PlacedSignature } from '@/lib/sign/document';
import type { DocxSigning } from '@/lib/sign/docx';

interface SigningFile {
  id: string;
  file: File;
  word: boolean;
  bytes?: Uint8Array;
  error?: string;
  docx?: DocxSigning;
  docxAnchor?: number;
  marks: PlacedSignature[];
}

const wordFile = (name: string) => /\.docx?$/i.test(name);
const filesKind = { ...PDF_FILES, accept: '.pdf,.docx,.doc', extensions: ['.pdf', '.docx', '.doc'], labelKey: 'kindOffice' as const };
const primary = 'inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40';
const secondary = 'inline-flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-40';

export default function SignPage() {
  const { locale, t } = useI18n();
  const c = signCopy[locale];
  const [files, setFiles] = useState<SigningFile[]>([]);
  const [activeId, setActiveId] = useState('');
  const [pending, setPending] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [appearance, setAppearance] = useState<SignatureAppearance | null>(null);
  const [details, setDetails] = useState<SignatureDetails>({ clarification: '', identity: '', role: '', date: false });
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const active = files.find(file => file.id === activeId) ?? files.find(file => file.bytes) ?? files[0];
  const signedFiles = files.filter(file => file.marks.length > 0);
  const locked = pending || exporting || placing;

  function update(id: string, patch: Partial<SigningFile>) {
    setFiles(previous => previous.map(file => file.id === id ? { ...file, ...patch } : file));
  }

  async function prepare(items: SigningFile[]) {
    if (locked || operation.current) return;
    const controller = new AbortController();
    const signal = controller.signal;
    operation.current = controller;
    setError('');
    setPending(true);
    let held = files.reduce((total, item) => total + (item.bytes?.length ?? 0), 0);
    try {
      for (const item of items) {
        if (signal.aborted) break;
        setProgress(item.word ? t.officeToPdf.converting(item.file.name) : item.file.name);
        try {
          assertFileSize(item.file, t);
          let bytes = new Uint8Array(await item.file.arrayBuffer());
          signal.throwIfAborted();
          if (item.word) {
            if (/\.docx$/i.test(item.file.name)) {
              const { inspectDocx } = await import('@/lib/sign/docx');
              const docx = await inspectDocx(bytes);
              signal.throwIfAborted();
              update(item.id, { docx });
            } else update(item.id, { docx: { kind: 'unsupported' } });
            const { engineSupported, getOfficeEngine, formatForFile, ENGINE_DOWNLOAD_BYTES } = await import('@/lib/office');
            if (!engineSupported()) {
              update(item.id, { error: t.officeToPdf.unsupportedBrowserBody });
              continue;
            }
            const engine = await getOfficeEngine(info => {
              if (signal.aborted) return;
              setProgress(info.phase === 'downloading'
                ? `${t.officeToPdf.downloading} ${info.fraction === null ? formatBytes(info.loadedBytes ?? 0) : Math.round(info.fraction * 100) + '%'} / ${formatBytes(ENGINE_DOWNLOAD_BYTES)}`
                : t.officeToPdf.starting);
            });
            signal.throwIfAborted();
            setProgress(t.officeToPdf.converting(item.file.name));
            bytes = new Uint8Array(await engine.convert(item.file, bytes, formatForFile(item.file.name)!, signal));
          }
          signal.throwIfAborted();
          if (held + bytes.length > MAX_BATCH_OUTPUT_BYTES) {
            update(item.id, { error: c.batchLimit });
            continue;
          }
          await openSignablePdf(bytes);
          if (signal.aborted) break;
          held += bytes.length;
          update(item.id, { bytes, error: undefined });
        } catch (failure) {
          if (signal.aborted) break;
          const described = describeError(failure, t);
          update(item.id, { error: failure instanceof SignedInputError ? c.alreadySigned :
            described.kind === 'encrypted' || described.kind === 'too-large' ? described.detail :
              item.word ? c.badWord : c.badPdf });
        }
      }
    } finally {
      if (signal.aborted) setFiles(previous => previous.map(file => !file.bytes && !file.error ? { ...file, error: t.officeToPdf.cancelledTitle } : file));
      operation.current = null;
      setPending(false);
      setProgress('');
    }
  }

  function addFiles(selected: File[]) {
    if (locked) return;
    const items = selected.map(file => ({ id: crypto.randomUUID(), file, word: wordFile(file.name), marks: [] }));
    setFiles(previous => [...previous, ...items]);
    if (!active) setActiveId(items[0]?.id ?? '');
    void prepare(items);
  }

  function createStamp(signature: SignatureAppearance, date: Date) {
    const lines = [
      details.clarification.trim() || signature.signer,
      details.identity.trim() && `${c.identity} ${details.identity.trim()}`,
      details.role.trim(),
      details.date && new Intl.DateTimeFormat(locale === 'es' ? 'es-AR' : 'en-US').format(date),
    ].filter((line): line is string => typeof line === 'string' && line !== '');
    return composeStamp(signature, lines);
  }

  async function place(page: number, viewport: PageViewport, point: Position) {
    if (!active?.bytes || !appearance || locked) return;
    setPlacing(true);
    setError('');
    try {
      const date = new Date();
      const signedOn = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
      const stamp = await createStamp(appearance, date);
      const { width, height } = placedDimensions({ width: stamp.width / viewport.width, height: stamp.height / viewport.height }, Math.min(0.48, 200 / (viewport.width / viewport.scale)));
      const mark: PlacedSignature = {
        id: crypto.randomUUID(), page, viewport, width, height,
        x: Math.max(0, Math.min(1 - width, point.x - width / 2)),
        y: Math.max(0, Math.min(1 - height, point.y - height / 2)),
        appearance, stamp: stamp.png, signedAt: date.toISOString(), signedOn,
      };
      setFiles(previous => previous.map(item => item.id === active.id ? { ...item, marks: [...item.marks, mark] } : item));
    } catch { setError(c.badImage); }
    finally { setPlacing(false); }
  }

  async function downloadWord(item: SigningFile) {
    if (locked || !appearance || item.docx?.kind !== 'ready') return;
    setExporting(true);
    setError('');
    try {
      const { exportSignedDocx, DOCX_MIME } = await import('@/lib/sign/docx');
      const stamp = await createStamp(appearance, new Date());
      const bytes = await exportSignedDocx(
        new Uint8Array(await item.file.arrayBuffer()),
        item.docxAnchor ?? item.docx.anchors[0].id,
        { bytes: base64Bytes(stamp.png), width: stamp.width, height: stamp.height },
      );
      downloadBlob(new Blob([bytes.slice()], { type: DOCX_MIME }),
        item.file.name.replace(/\.docx$/i, c.suffix.replace(/\.pdf$/, '.docx')));
    } catch { setError(c.docxError); }
    finally { setExporting(false); }
  }

  async function download(items: SigningFile[]) {
    if (locked || !items.length) return;
    setExporting(true);
    setError('');
    try {
      const { pdfNameFor, uniqueNames } = await import('@/lib/office');
      const names = uniqueNames(items.map(item => derivedFileName(pdfNameFor(item.file.name), c.suffix).replace(/[\\/]/g, '_')));
      if (items.length === 1) {
        const bytes = await exportSignedPdf(items[0].bytes!, items[0].marks);
        downloadBlob(new Blob([bytes.slice()], { type: 'application/pdf' }), names[0]);
        return;
      }
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      for (const [index, item] of items.entries()) {
        setProgress(item.file.name);
        zip.file(names[index], await exportSignedPdf(item.bytes!, item.marks));
      }
      downloadBlob(await zip.generateAsync({ type: 'blob' }), c.zip);
    } catch { setError(c.exportError); }
    finally { setExporting(false); setProgress(''); }
  }

  const copy = t.tools.sign;
  return <><Navbar /><main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-8 sm:px-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-3xl font-semibold tracking-tight">{copy.title}</h1><p className="mt-1 text-sm text-gray-600">{copy.tagline}</p></div>
      {signedFiles.length > 1 && <button type="button" className={primary} disabled={locked} onClick={() => void download(signedFiles)}><Download size={17} />{c.downloadAll}</button>}
    </header>
    <p className="text-sm text-gray-600">{c.notice}</p>
    <FileDropzone inputId="sign-documents-input" kind={filesKind} multiple disabled={locked} onFilesSelected={addFiles}
      className="flex min-h-16 cursor-pointer items-center justify-center gap-3 rounded-2xl border border-dashed border-indigo-300 bg-indigo-50/50 p-4 text-center hover:bg-indigo-50">
      <FileUp className="text-indigo-700" size={22} /><div><p className="font-semibold text-indigo-900">{files.length ? c.add : c.choose}</p><p className="text-xs text-gray-600">{c.formats}</p></div>
    </FileDropzone>
    {(pending || exporting) && <div role="status" className="flex flex-wrap items-center gap-2 text-sm"><Loader2 size={17} className="animate-spin" />{progress || c.pending}
      {pending && <button type="button" className={secondary} onClick={() => operation.current?.abort()}>{c.cancel}</button>}
    </div>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
        {files.length > 0 && <section aria-label={c.documents} className="rounded-xl border border-gray-200 bg-white p-3">
          <ul className="flex flex-wrap gap-2">
            {files.map(item => <li className="min-w-0 max-w-full rounded-lg border border-gray-200" key={item.id}>
              <div className="flex items-center">
                <button type="button" disabled={exporting || placing} aria-pressed={item.id === active?.id} onClick={() => setActiveId(item.id)}
                  className="min-w-0 break-all rounded-lg px-3 py-2 text-left text-sm aria-pressed:bg-indigo-50 aria-pressed:text-indigo-900">
                  <span className="font-medium">{item.file.name}</span>
                  <span className="block text-xs text-gray-600">{item.marks.length ? c.signed : item.error ? '!' : item.bytes ? item.word ? c.word : c.ready : c.pending}</span>
                </button>
                <button type="button" aria-label={`${c.remove} ${item.file.name}`} disabled={locked} className="px-2 text-sm text-gray-600 disabled:opacity-40"
                  onClick={() => setFiles(previous => previous.filter(file => file.id !== item.id))}>×</button>
              </div>
            </li>)}
          </ul>
          {signedFiles.length > 0 && files.length > signedFiles.length && <p className="mt-2 text-xs text-gray-600">{c.unsigned(files.length - signedFiles.length)}</p>}
        </section>}
        {active?.error && <div role="alert" className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
          <p>{active.error}</p><button type="button" disabled={locked} className={secondary} onClick={() => void prepare([active])}>{c.retry}</button>
        </div>}
        {active?.docx && <section className="space-y-2 rounded-xl border border-gray-200 bg-white p-3 text-sm">
          {active.docx.kind === 'ready' ? <>
            <p className="text-gray-600">{c.docxReady}</p>
            <label className="block font-medium">{c.docxAnchor}
              <select className="ml-2 max-w-full rounded-lg border border-gray-300 px-2 py-1"
                value={active.docxAnchor ?? active.docx.anchors[0].id}
                disabled={locked} onChange={event => update(active.id, { docxAnchor: Number(event.target.value) })}>
                {active.docx.anchors.map(anchor => <option key={anchor.id} value={anchor.id}>{anchor.label}</option>)}
              </select>
            </label>
            <button type="button" className={secondary} disabled={locked || !appearance} onClick={() => void downloadWord(active)}>
              <Download size={17} />{c.downloadDocx}
            </button>
          </> : <p className="text-gray-600">{{
            protected: c.docxProtected, signed: c.docxSigned, 'no-anchor': c.docxNoAnchor, unsupported: c.docxUnsupported,
          }[active.docx.kind]}</p>}
        </section>}
        {active?.bytes ? <>
          {appearance && <p className="text-sm text-gray-600">{c.placement}</p>}
          {active.marks.length > 0 && <button type="button" className={primary} disabled={locked} onClick={() => void download([active])}><Download size={17} />{c.download}</button>}
          <DocumentPreview key={active.id} name={active.file.name} source={active.bytes} marks={active.marks}
            canPlace={!!appearance && !locked} onPlace={(page, viewport, point) => void place(page, viewport, point)}
            onEdit={(id, patch) => update(active.id, { marks: active.marks.map(mark => mark.id === id ? { ...mark, ...patch } : mark) })}
            onRemove={id => update(active.id, { marks: active.marks.filter(mark => mark.id !== id) })} />
        </> : !active && <div className="grid min-h-56 place-items-center rounded-2xl border border-gray-200 bg-gray-50 p-6 text-sm text-gray-600">{c.empty}</div>}
      </div>
      <div className="min-w-0 lg:row-start-1 lg:col-start-2"><SignatureEditor appearance={appearance} onChoose={setAppearance} details={details} onDetails={setDetails} /></div>
    </div>
  </main><OfficeCanvas /></>;
}
