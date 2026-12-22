import { requireAccount } from '@/lib/account/auth';
import { isSavedProviderId } from '@/lib/account/contracts';
import { isSameOriginRequest } from '@/lib/http-origin';
import { parseSignature, SIGNATURE_EDGE, SIGNATURE_PNG_LIMIT } from '@/lib/sign/contracts';
import { deleteSignature, listSignatures, loadSignature, saveSignature } from '@/lib/sign/store';
import { TranslationError } from '@/lib/translation/contracts';
import { readBounded } from '@/lib/translation/provider';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });

function failure(error: unknown) {
  return error instanceof TranslationError
    ? json({ error: error.code }, error.status)
    : json({ error: 'account_unavailable' }, 503);
}

export async function GET(request: Request) {
  try {
    const { ownerId } = await requireAccount();
    const id = new URL(request.url).searchParams.get('id');
    if (id === null) return json(await listSignatures(ownerId));
    if (!isSavedProviderId(id)) return json({ error: 'invalid_request' }, 400);
    const signature = await loadSignature(ownerId, id);
    return signature ? json(signature) : json({ error: 'signature_not_found' }, 404);
  } catch (error) { return failure(error); }
}

async function mutate(request: Request, remove: boolean) {
  try {
    if (!isSameOriginRequest(request)) return json({ error: 'origin_rejected' }, 403);
    const { ownerId } = await requireAccount();
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return json({ error: 'invalid_request' }, 400);
    }
    let value;
    try {
      value = JSON.parse(await readBounded(request.body, remove ? 512 : SIGNATURE_PNG_LIMIT + 4096));
    } catch (error) {
      if (error instanceof TranslationError) throw error;
      return json({ error: 'invalid_request' }, 400);
    }
    if (remove) {
      if (!isSavedProviderId(value?.id)) return json({ error: 'invalid_request' }, 400);
      return await deleteSignature(ownerId, value.id)
        ? new Response(null, { status: 204, headers })
        : json({ error: 'signature_not_found' }, 404);
    }
    const signature = parseSignature(value);
    if (!signature) return json({ error: 'invalid_request' }, 400);
    const bytes = Buffer.from(signature.png, 'base64');
    if (bytes.length < 45 || bytes.toString('base64') !== signature.png ||
        bytes.toString('ascii', 12, 16) !== 'IHDR' ||
        ![bytes.readUInt32BE(16), bytes.readUInt32BE(20)].every(edge => edge > 0 && edge <= SIGNATURE_EDGE)) {
      return json({ error: 'invalid_request' }, 400);
    }
    const saved = await saveSignature(ownerId, signature);
    return saved ? json(saved, 201) : json({ error: 'signature_limit' }, 409);
  } catch (error) { return failure(error); }
}

export function POST(request: Request) { return mutate(request, false); }
export function DELETE(request: Request) { return mutate(request, true); }
