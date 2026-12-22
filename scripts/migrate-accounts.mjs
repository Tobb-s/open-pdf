import nextEnv from '@next/env';
import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const production = process.argv.includes('--production');
if (!production) nextEnv.loadEnvConfig(process.cwd(), true);
const databaseUrl = production ? parseEnv(readFileSync('.env.production.local', 'utf8')).DATABASE_URL
  : process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const sql = neon(databaseUrl);
await sql`CREATE TABLE IF NOT EXISTS openpdf_provider_credentials (
  id uuid NOT NULL,
  owner_id text NOT NULL,
  label varchar(80) NOT NULL,
  provider text NOT NULL CHECK (provider IN ('openai', 'gemini', 'compatible')),
  model varchar(120) NOT NULL,
  base_url varchar(500),
  key_hint varchar(8) NOT NULL,
  ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id)
)`;
await sql`CREATE TABLE IF NOT EXISTS openpdf_signatures (
  id uuid NOT NULL,
  owner_id text NOT NULL,
  slot integer NOT NULL CHECK (slot BETWEEN 1 AND 8),
  label varchar(80) NOT NULL,
  signer varchar(120) NOT NULL,
  ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id),
  UNIQUE (owner_id, slot)
)`;
console.log('Account schema ready. No credentials printed.');
