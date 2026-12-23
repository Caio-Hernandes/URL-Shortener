import { join } from 'node:path';
import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from './lib/app-error.js';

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

/** Link inexistente: quem abre no navegador recebe a página; os outros clientes, o JSON do errorHandler. */
export function createLinkNotFoundPage(dir: string) {
  return (err: unknown, req: Request, res: Response, next: NextFunction) => {
    const isMissingLink =
      err instanceof AppError && err.status === 404 && !req.path.startsWith('/api/');
    // JSON vem primeiro porque o curl e outros aceitam qualquer formato.
    if (!isMissingLink || req.accepts(['json', 'html']) !== 'html') {
      next(err);
      return;
    }
    res.status(404).vary('Accept').sendFile(join(dir, 'index.html'));
  };
}
