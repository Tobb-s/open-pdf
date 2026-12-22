import { NextResponse, type NextRequest } from 'next/server';
import { accountsAvailable, getAuth, googleSignInAvailable } from '@/lib/account/auth';

export async function proxy(request: NextRequest) {
  if (!accountsAvailable()) {
    if (request.nextUrl.pathname.startsWith('/auth/')) {
      return NextResponse.redirect(new URL('/es/account', request.url));
    }
    return NextResponse.next();
  }
  if (request.nextUrl.pathname === '/auth/login' && request.nextUrl.searchParams.has('connection')) {
    const connection = request.nextUrl.searchParams.getAll('connection');
    if (connection.length !== 1 ||
        (connection[0] !== 'Username-Password-Authentication' &&
         (connection[0] !== 'google-oauth2' || !googleSignInAvailable()))) {
      return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  return getAuth().middleware(request);
}
export const config = {
  matcher: ['/auth/:path*', '/api/account/:path*', '/api/models', '/api/translate', '/api/translation-review', '/es/account', '/en/account'],
};
