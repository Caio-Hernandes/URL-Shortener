import type { NextFunction, Request, Response } from 'express';
import { AppError } from './lib/app-error.js';
import { isDatabaseUnavailable } from './lib/database.js';

// Os 4 parâmetros são obrigatórios: é assim que o Express reconhece um middleware de erro.
export function errorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message });
    return;
  }

  // 503 diz que a falha é temporária. Repetir é seguro: a mesma URL sempre devolve o mesmo link.
  if (isDatabaseUnavailable(err)) {
    console.error('Banco indisponível:', err instanceof Error ? err.message.trim() : err);
    res
      .status(503)
      .set('Retry-After', '1')
      .json({ error: 'Serviço temporariamente indisponível. Tente novamente.' });
    return;
  }

  // Erros do cliente (JSON malformado, "%ZZ" na URL) já chegam com status 4xx.
  const status =
    err instanceof Error && 'status' in err && typeof err.status === 'number' ? err.status : 500;

  if (status >= 400 && status < 500) {
    res.status(status).json({ error: 'Requisição inválida.' });
    return;
  }

  console.error(err);
  res.status(500).json({ error: 'Erro interno.' });
}
