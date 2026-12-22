import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { UrlController } from './url-controller.js';

export function createUrlRoutes(controller: UrlController, limitCreation: RequestHandler): Router {
  const router = Router();
  router.post('/api/urls', limitCreation, controller.create);
  router.get('/:code', controller.redirect);
  return router;
}
