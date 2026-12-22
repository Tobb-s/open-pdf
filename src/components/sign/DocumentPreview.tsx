'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { PDFDocumentProxy, PageViewport } from 'pdfjs-dist';
import { openPdf, renderPageToCanvas } from '@/lib/pdfjs';
import { useI18n } from '@/lib/i18n/context';
import { signCopy } from '@/lib/sign/copy';
import { pngUrl } from '@/lib/sign/appearance';
import { placedDimensions, type PlacedSignature } from '@/lib/sign/document';

export interface Position { x: number; y: number }
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

export default function DocumentPreview({ source, name, marks, canPlace, onPlace, onEdit, onRemove }: {
  source: Uint8Array;
  name: string;
  marks: readonly PlacedSignature[];
  canPlace: boolean;
  onPlace: (page: number, view: PageViewport, point: Position) => void;
  onEdit: (id: string, patch: Partial<Pick<PlacedSignature, 'x' | 'y' | 'width' | 'height'>>) => void;
  onRemove: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const c = signCopy[locale];
  const canvas = useRef<HTMLCanvasElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const dragging = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [index, setIndex] = useState(1);
  const [rendered, setRendered] = useState<{ index: number; viewport: PageViewport }>();
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const pending = openPdf(source);
    pending.then(value => { if (active) setPdf(value.document); })
      .catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      void pending.then(value => value.destroy()).catch(() => {});
    };
  }, [source]);

  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !target) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const page = await pdf.getPage(index);
        if (controller.signal.aborted) return;
        const base = page.getViewport({ scale: 1 });
        const { viewport } = await renderPageToCanvas(page, target, 1100 / Math.max(base.width, base.height), { signal: controller.signal });
        if (!controller.signal.aborted) setRendered({ index, viewport });
      } catch { if (!controller.signal.aborted) setFailed(true); }
    })();
    return () => controller.abort();
  }, [pdf, index]);

  const view = rendered?.index === index && !failed ? rendered.viewport : undefined;
  const pageMarks = marks.filter(mark => mark.page === index);
  const current = pageMarks.find(mark => mark.id === selected) ?? pageMarks.at(-1);
  function coordinates(event: PointerEvent): Position {
    const box = sheet.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  }
  function move(mark: PlacedSignature, x: number, y: number) {
    onEdit(mark.id, { x: clamp(x, 1 - mark.width), y: clamp(y, 1 - mark.height) });
  }
  function navigate(page: number) {
    setFailed(false);
    setRendered(undefined);
    dragging.current = null;
    setIndex(page);
  }

  return <section aria-label={c.docPreview} className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 break-all text-sm font-semibold">{name}</h2>
      {pdf && <nav aria-label={c.docPreview} className="flex items-center gap-2 text-sm">
        <button type="button" aria-label={t.studio.previous} className="rounded border border-gray-300 p-2 disabled:opacity-30" disabled={index <= 1} onClick={() => navigate(index - 1)}><ChevronLeft size={16} /></button>
        <span>{t.studio.pageOf(index, pdf.numPages)}</span>
        <button type="button" aria-label={t.studio.next} className="rounded border border-gray-300 p-2 disabled:opacity-30" disabled={index >= pdf.numPages} onClick={() => navigate(index + 1)}><ChevronRight size={16} /></button>
      </nav>}
    </div>
    {view && (canPlace || current) && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-sm">
      {canPlace && <button type="button" className="rounded border border-gray-300 px-2 py-1" onClick={() => onPlace(index, view, { x: 0.5, y: 0.5 })}>{c.place}</button>}
      {current && <>
        <label className="flex items-center gap-2">{c.size}
          <input type="range" min={5} max={100} value={Math.round(current.width * 100)} onChange={event => {
            const size = placedDimensions(current, Number(event.target.value) / 100);
            onEdit(current.id, { ...size, x: clamp(current.x, 1 - size.width), y: clamp(current.y, 1 - size.height) });
          }} />
        </label>
        <button type="button" className="text-red-700 underline" onClick={() => onRemove(current.id)}>{c.removeMark}</button>
      </>}
    </div>}
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-gray-100 p-2 sm:p-4">
      {failed ? <p role="alert" className="p-4 text-sm">{c.renderError}</p> : !view && <div role="status" className="flex justify-center p-8"><Loader2 className="animate-spin" aria-label={c.pending} /></div>}
      <div ref={sheet} className="relative mx-auto w-fit max-w-full bg-white shadow-sm"
        style={{ display: view ? 'block' : 'none' }}>
        <canvas ref={canvas} aria-label={c.docPreview} className={canPlace ? 'block h-auto max-w-full cursor-crosshair' : 'block h-auto max-w-full'}
          onPointerUp={event => { if (view && canPlace && event.button === 0) onPlace(index, view, coordinates(event)); }} />
        {view && pageMarks.map((mark, i) => (
          <button key={mark.id} type="button" aria-label={`${c.placed} ${i + 1}`}
            className={`absolute cursor-move touch-none border ${current?.id === mark.id ? 'border-indigo-500' : 'border-transparent hover:border-indigo-300'}`}
            style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, width: `${mark.width * 100}%`, height: `${mark.height * 100}%` }}
            onFocus={() => setSelected(mark.id)}
            onPointerDown={event => {
              if (event.button !== 0) return;
              const point = coordinates(event);
              dragging.current = { id: mark.id, dx: point.x - mark.x, dy: point.y - mark.y };
              setSelected(mark.id);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              const drag = dragging.current;
              if (!drag || drag.id !== mark.id) return;
              const point = coordinates(event);
              move(mark, point.x - drag.dx, point.y - drag.dy);
            }}
            onLostPointerCapture={() => { dragging.current = null; }}
            onKeyDown={event => {
              const offset = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
              if (!offset) return;
              event.preventDefault();
              move(mark, mark.x + offset[0] * 0.01, mark.y + offset[1] * 0.01);
            }}>
            {/* The preview and PDF use the exact same composed PNG. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pngUrl(mark.stamp)} alt="" draggable={false} className="h-full w-full" />
          </button>
        ))}
      </div>
    </div>
  </section>;
}
