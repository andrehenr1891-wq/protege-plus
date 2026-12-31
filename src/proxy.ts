import { NextRequest, NextResponse } from 'next/server';

const PROTECTED_PREFIXES = ['/cliente', '/admin', '/parceiro', '/vendedor'];

/**
 * Next.js 16 proxy (substitui middleware.ts).
 * Faz apenas verificação leve de cookie de sessão; a validação real de sessão,
 * RBAC e RLS ocorre no servidor em cada página e Route Handler.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const requiresAuth = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (requiresAuth) {
    const hasSessionCookie = Boolean(request.cookies.get('protege_session')?.value);
    if (!hasSessionCookie) {
      const loginUrl = new URL('/entrar', request.url);
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/cliente/:path*', '/admin/:path*', '/parceiro/:path*', '/vendedor/:path*'],
};
