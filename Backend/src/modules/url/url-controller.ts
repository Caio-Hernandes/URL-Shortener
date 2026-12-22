import type { Request, Response } from 'express';
import type { RecordAccess } from '../analytics/access-event.js';
import type { UrlService } from './url-service.js';

// O Express 5 encaminha ao errorHandler os erros de handlers async; não precisa de try/catch.
export function createUrlController(service: UrlService, recordAccess: RecordAccess) {
  return {
    async create(req: Request, res: Response) {
      const { created, ...link } = await service.shorten(req.body?.url);
      res.status(created ? 201 : 200).json(link);
    },

    async redirect(req: Request<{ code: string }>, res: Response) {
      const { code } = req.params;
      res.redirect(302, await service.resolve(code));

      // Depois da resposta e sem await: abrir um link nunca espera pelo analytics.
      if (req.method === 'GET') {
        recordAccess({ code, referer: req.get('referer'), userAgent: req.get('user-agent') });
      }
    },
  };
}

export type UrlController = ReturnType<typeof createUrlController>;
