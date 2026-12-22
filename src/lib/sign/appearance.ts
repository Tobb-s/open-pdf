import { base64Bytes } from './document';
import { SIGNATURE_EDGE, SIGNATURE_PNG_LIMIT, type SignatureAppearance } from './contracts';

export const SIGNATURE_STYLES = ['classic', 'handwritten', 'simple'] as const;
export type SignatureStyle = typeof SIGNATURE_STYLES[number];
const fonts: Record<SignatureStyle, string> = {
  classic: 'italic 100px Georgia, serif',
  handwritten: '100px "Segoe Script", "Apple Chancery", "Comic Sans MS", cursive',
  simple: 'italic 100px Arial, sans-serif',
};

function drawing(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  return { canvas, context };
}

export function typedAppearance(signer: string, style: SignatureStyle): SignatureAppearance {
  const { canvas, context } = drawing(SIGNATURE_EDGE, 190);
  context.fillStyle = '#172554';
  context.font = fonts[style];
  context.textBaseline = 'middle';
  context.fillText(signer, 24, 97, canvas.width - 48);
  return { signer, method: 'typed', png: canvas.toDataURL('image/png').split(',')[1] };
}

export async function imageAppearance(
  bytes: Uint8Array, signer: string, method: 'drawn' | 'image',
): Promise<SignatureAppearance> {
  const image = await createImageBitmap(new Blob([bytes.slice()]));
  try {
    for (const edge of [SIGNATURE_EDGE, 640, 440, 300]) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height));
      const { canvas, context } = drawing(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png').split(',')[1];
      if (png.length <= SIGNATURE_PNG_LIMIT) return { signer, method, png };
    }
    throw new Error('Signature image too large');
  } finally { image.close(); }
}

export async function composeStamp(appearance: SignatureAppearance, lines: string[]) {
  const image = await createImageBitmap(new Blob([base64Bytes(appearance.png)], { type: 'image/png' }));
  try {
    const width = SIGNATURE_EDGE;
    const signatureHeight = Math.min(290, Math.max(40, Math.round(image.height / image.width * width)));
    const { canvas, context } = drawing(width, signatureHeight + lines.length * 41 + 20);
    const scale = Math.min(width / image.width, signatureHeight / image.height);
    context.drawImage(image, 0, (signatureHeight - image.height * scale) / 2, image.width * scale, image.height * scale);
    context.fillStyle = '#243047';
    context.font = '31px Arial, sans-serif';
    context.textBaseline = 'middle';
    lines.forEach((line, index) => context.fillText(line, 24, signatureHeight + 31 + index * 41, width - 48));
    return { png: canvas.toDataURL('image/png').split(',')[1], width, height: canvas.height };
  } finally { image.close(); }
}

export const pngUrl = (png: string) => `data:image/png;base64,${png}`;
