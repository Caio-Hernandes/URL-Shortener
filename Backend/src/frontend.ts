import { join } from 'node:path';
import express, { Router } from 'express';
import type { Request, Response } from 'express';

/** Entrega as páginas compiladas do React (Frontend/dist). */
export function createFrontendRoutes(dir: string) {
  // Sem caseSensitive, /ADMiN (um código de link possível) abriria o painel.
  const router = Router({ caseSensitive: true });

  // O nome dos arquivos muda quando o conteúdo muda, então podem ficar em cache para sempre.
  // Sem redirect, "/assets" sozinho continua podendo ser um link.
  router.use(
    '/assets',
    express.static(join(dir, 'assets'), { immutable: true, maxAge: '1y', index: false, redirect: false }),
  );
  router.get(['/', '/admin'], (_req: Request, res: Response) => {
    res.sendFile(join(dir, 'index.html'));
  });
  return router;
}
