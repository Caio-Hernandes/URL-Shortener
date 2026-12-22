import type { CookieOptions, Request } from 'express';

export const SESSION_COOKIE = 'admin_session';

export function sessionCookieOptions(baseUrl: string): CookieOptions {
  return {
    httpOnly: true, // o JavaScript da página não consegue ler
    sameSite: 'strict', // o navegador não envia a partir de outros sites
    secure: baseUrl.startsWith('https:'), // em produção, só por HTTPS
    path: '/api', // não vai junto quando alguém abre um link curto
  };
}

export function readSessionCookie(req: Request): string | null {
  const cookies = req.get('cookie')?.split(';') ?? [];
  const prefix = `${SESSION_COOKIE}=`;
  const found = cookies.map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(prefix));
  return found?.slice(prefix.length) ?? null;
}
