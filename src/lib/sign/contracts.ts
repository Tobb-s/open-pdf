export const SIGNATURE_LIMIT = 8;
export const SIGNATURE_PNG_LIMIT = 360_000; // Base64 characters
export const SIGNATURE_EDGE = 900;

export type SignatureMethod = 'typed' | 'drawn' | 'image';
export interface SignatureAppearance {
  signer: string;
  method: SignatureMethod;
  png: string;
}
export interface SavedSignature {
  id: string;
  label: string;
  signer: string;
}

export function parseSignature(value: unknown): (SignatureAppearance & { label: string }) | null {
  if (!value || typeof value !== 'object') return null;
  const { signer, method, png, label } = value as Record<string, unknown>;
  if (typeof signer !== 'string' || !signer.trim() || signer.length > 120 ||
      typeof label !== 'string' || !label.trim() || label.length > 80 ||
      (method !== 'typed' && method !== 'drawn' && method !== 'image') ||
      typeof png !== 'string' || png.length > SIGNATURE_PNG_LIMIT ||
      !png.startsWith('iVBORw0KGgo') || !/^[A-Za-z0-9+/]+={0,2}$/.test(png)) return null;
  return { signer: signer.trim(), method, png, label: label.trim() };
}
