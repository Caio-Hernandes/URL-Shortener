import type { Request, Response } from 'express';
import type { UrlService } from './url-service.js';

// O Express 5 encaminha ao errorHandler os erros de handlers async; não precisa de try/catch.
export function createUrlController(service: UrlService) {
  return {
    async create(req: Request, res: Response) {
      const { created, ...link } = await service.shorten(req.body?.url);
      res.status(created ? 201 : 200).json(link);
    },

    async redirect(req: Request<{ code: string }>, res: Response) {
      res.redirect(302, await service.resolve(req.params.code));
    },
  };
}

export type UrlController = ReturnType<typeof createUrlController>;
