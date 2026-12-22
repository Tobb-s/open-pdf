import { degrees } from 'pdf-lib';
import { loadPdf, savePdf } from '@/lib/pdfio';
import { attachSignatureAudit } from '@/lib/studio/signatureAudit';
import { summarizeStructures } from '@/lib/verify/structural';
import type { SignatureAppearance } from './contracts';

export class SignedInputError extends Error {}

export interface PlacedSignature {
  id: string;
  page: number;
  // These coordinates use the same normalized space as the page preview.
  x: number;
  y: number;
  width: number;
  height: number;
  viewport: {
    width: number;
    height: number;
    convertToPdfPoint(x: number, y: number): number[];
  };
  appearance: SignatureAppearance;
  stamp: string;
  signedAt: string;
  signedOn: string;
}

export async function openSignablePdf(source: Uint8Array) {
  const document = await loadPdf(source, { updateMetadata: false });
  if (!document.getPageCount()) throw new Error('No pages');
  if (summarizeStructures(document).categories.signatures) throw new SignedInputError();
  return document;
}

export function placedDimensions(mark: Pick<PlacedSignature, 'width' | 'height'>, requestedWidth: number) {
  const ratio = mark.height / mark.width;
  const width = Math.min(1, 1 / ratio, Math.max(0.05, requestedWidth));
  return { width, height: width * ratio };
}

export function base64Bytes(encoded: string) {
  return Uint8Array.from(atob(encoded), value => value.charCodeAt(0));
}

export async function exportSignedPdf(source: Uint8Array, signatures: readonly PlacedSignature[]) {
  if (!signatures.length) throw new Error('At least one signature is required');
  const document = await openSignablePdf(source);
  for (const mark of signatures) {
    const page = document.getPage(mark.page - 1);
    const view = mark.viewport;
    const x = mark.x * view.width;
    const y = (mark.y + mark.height) * view.height;
    const [left, bottom] = view.convertToPdfPoint(x, y);
    const [rightX, rightY] = view.convertToPdfPoint(x + mark.width * view.width, y);
    const [topX, topY] = view.convertToPdfPoint(x, y - mark.height * view.height);
    const stamp = await document.embedPng(base64Bytes(mark.stamp));
    page.drawImage(stamp, {
      x: left, y: bottom,
      width: Math.hypot(rightX - left, rightY - bottom),
      height: Math.hypot(topX - left, topY - bottom),
      rotate: degrees(Math.atan2(rightY - bottom, rightX - left) * 180 / Math.PI),
    });
    await attachSignatureAudit(document, {
      id: mark.id, signer: mark.appearance.signer, method: mark.appearance.method,
      reason: '', signedAt: mark.signedAt, signedOn: mark.signedOn,
    }, base64Bytes(mark.stamp), mark.page);
  }
  return savePdf(document, { updateFieldAppearances: false });
}
