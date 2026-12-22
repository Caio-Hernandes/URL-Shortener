import { Router } from 'express';
import type { UrlController } from './url-controller.js';

export function createUrlRoutes(controller: UrlController): Router {
  const router = Router();
  router.post('/api/urls', controller.create);
  router.get('/:code', controller.redirect);
  return router;
}
