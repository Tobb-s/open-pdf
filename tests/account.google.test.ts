import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
const { getSession, middleware } = vi.hoisted(() => ({
  getSession: vi.fn(),
  middleware: vi.fn(),
}));
vi.mock('@auth0/nextjs-auth0/server', () => ({
  Auth0Client: class { getSession = getSession; middleware = middleware; },
}));

import { requireAccount } from '@/lib/account/auth';
import { proxy } from '@/proxy';

const password = 'Username-Password-Authentication';
const google = 'google-oauth2';
const base = 'https://openpdf.test';
const login = (query = '') => new NextRequest(`${base}/auth/login${query}`);

beforeEach(() => {
  vi.stubEnv('AUTH0_DOMAIN', 'tenant.example');
  for (const key of ['AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET', 'AUTH0_SECRET', 'DATABASE_URL', 'ACCOUNT_VAULT_KEY']) {
    vi.stubEnv(key, 'test-configured');
  }
  vi.stubEnv('AUTH0_GOOGLE_SIGN_IN', '');
  middleware.mockReset().mockResolvedValue(new Response(null, { status: 307 }));
  getSession.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('Google login with existing email/password access', () => {
  it('keeps login and registration available while Google is disabled', async () => {
    for (const query of ['', '?screen_hint=signup', `?connection=${password}`]) {
      expect((await proxy(login(query))).status).toBe(307);
    }
    expect((await proxy(login(`?connection=${google}`))).status).toBe(404);
    expect(middleware).toHaveBeenCalledTimes(3);
  });

  it('delegates Google to the Auth0 SDK only when enabled and lets it handle the callback', async () => {
    vi.stubEnv('AUTH0_GOOGLE_SIGN_IN', 'true');
    const request = login(`?connection=${google}&returnTo=%2Fen%2Faccount`);
    expect((await proxy(request)).status).toBe(307);
    expect(middleware).toHaveBeenLastCalledWith(request);
    const callback = new NextRequest(`${base}/auth/callback`);
    expect((await proxy(callback)).status).toBe(307);
    expect(middleware).toHaveBeenLastCalledWith(callback);
  });

  it('rejects ambiguous and unsupported connection choices', async () => {
    vi.stubEnv('AUTH0_GOOGLE_SIGN_IN', 'true');
    expect((await proxy(login(`?connection=${google}&connection=${password}`))).status).toBe(404);
    expect((await proxy(login('?connection=unknown'))).status).toBe(404);
    expect(middleware).not.toHaveBeenCalled();
  });

  it('keeps two Google users and a password account with the same email distinct', async () => {
    for (const sub of ['google-oauth2|one', 'google-oauth2|two', 'auth0|one']) {
      getSession.mockResolvedValueOnce({ user: { sub, email: 'test@example.invalid' } });
      expect((await requireAccount()).ownerId).toBe(`tenant.example:${sub}`);
    }
  });
});
