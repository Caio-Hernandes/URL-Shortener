import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { AppError } from '../../lib/app-error.js';
import { SESSION_DURATION_MS } from './session.js';
import type { Auth } from './session.js';
import { SESSION_COOKIE, sessionCookieOptions } from './session-cookie.js';

type Dependencies = {
  auth: Auth;
  requireAdmin: RequestHandler;
  limitLogin: RequestHandler;
  baseUrl: string;
};

export function createAuthRoutes({ auth, requireAdmin, limitLogin, baseUrl }: Dependencies) {
  const cookieOptions = sessionCookieOptions(baseUrl);
  const router = Router();

  // Entrar: troca a chave por uma sessão temporária.
  router.post('/api/admin/session', limitLogin, (req: Request, res: Response) => {
    if (!auth.isValidKey(req.body?.key)) throw new AppError(401, 'Senha inválida.');
    res
      .cookie(SESSION_COOKIE, auth.createSession(), { ...cookieOptions, maxAge: SESSION_DURATION_MS })
      .sendStatus(204);
  });

  // Saber se há sessão: o JavaScript não lê o cookie, então precisa perguntar.
  router.get('/api/admin/session', requireAdmin, (_req: Request, res: Response) => {
    res.sendStatus(204);
  });

  // Sair.
  router.delete('/api/admin/session', (_req: Request, res: Response) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions).sendStatus(204);
  });

  return router;
}
