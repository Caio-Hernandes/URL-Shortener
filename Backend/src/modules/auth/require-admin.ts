import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../lib/app-error.js';
import type { Auth } from './session.js';
import { readSessionCookie } from './session-cookie.js';

/** Aceita a sessão do navegador (cookie) ou a chave direta (Bearer), para ferramentas de API. */
export function createRequireAdmin(auth: Auth) {
  return (req: Request, res: Response, next: NextFunction) => {
    const session = readSessionCookie(req);
    const [, key] = /^Bearer (.+)$/i.exec(req.get('authorization') ?? '') ?? [];

    if (!(session && auth.isValidSession(session)) && !auth.isValidKey(key)) {
      throw new AppError(401, 'Acesso restrito ao administrador.');
    }

    res.set('Cache-Control', 'no-store'); // navegador e proxies não guardam dados do admin
    next();
  };
}
