import 'server-only';
import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { openCredential, sealCredential } from '@/lib/account/crypto';
import { SIGNATURE_LIMIT, type SavedSignature, type SignatureAppearance } from './contracts';

function db() {
  return neon(process.env.DATABASE_URL!);
}

function binding(owner: string, id: string): string {
  return JSON.stringify(['openpdf-signature', owner, id]);
}

export async function listSignatures(owner: string): Promise<SavedSignature[]> {
  return (await db()`SELECT id, label, signer FROM openpdf_signatures
    WHERE owner_id = ${owner} ORDER BY created_at, id`) as SavedSignature[];
}

export async function saveSignature(owner: string, input: SignatureAppearance & { label: string }) {
  const id = randomUUID();
  const { label, signer, method, png } = input;
  const ciphertext = sealCredential(JSON.stringify({ signer, method, png }), binding(owner, id));
  const rows = await db()`INSERT INTO openpdf_signatures (id, owner_id, slot, label, signer, ciphertext)
    SELECT ${id}, ${owner}, candidate.slot, ${label}, ${signer}, ${ciphertext}
    FROM generate_series(1, ${SIGNATURE_LIMIT}::integer) AS candidate(slot)
    WHERE NOT EXISTS (SELECT 1 FROM openpdf_signatures
      WHERE owner_id = ${owner} AND slot = candidate.slot)
    ORDER BY candidate.slot LIMIT 1
    ON CONFLICT (owner_id, slot) DO NOTHING
    RETURNING id, label, signer`;
  return (rows[0] as SavedSignature | undefined) ?? null;
}

export async function loadSignature(owner: string, id: string): Promise<SignatureAppearance | null> {
  const rows = await db()`SELECT ciphertext FROM openpdf_signatures WHERE owner_id = ${owner} AND id = ${id}`;
  return rows.length ? JSON.parse(openCredential(rows[0].ciphertext, binding(owner, id))) : null;
}

export async function deleteSignature(owner: string, id: string) {
  const rows = await db()`DELETE FROM openpdf_signatures WHERE owner_id = ${owner} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}
