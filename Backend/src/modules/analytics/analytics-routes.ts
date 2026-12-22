import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { AnalyticsController } from './analytics-controller.js';

export function createAnalyticsRoutes(controller: AnalyticsController, requireAdmin: RequestHandler) {
  const router = Router();
  // Vale para tudo sob /api/analytics, inclusive rotas que forem criadas depois.
  router.use('/api/analytics', requireAdmin);

  router.get('/api/analytics/overview', controller.overview);
  router.get('/api/analytics/top-urls', controller.topUrls);
  router.get('/api/analytics/top-domains', controller.topDomains);
  router.get('/api/analytics/devices', controller.devices);
  router.get('/api/analytics/referrers', controller.referrers);
  router.get('/api/analytics/timeseries', controller.timeseries);
  router.get('/api/urls', requireAdmin, controller.listUrls);
  router.get('/api/urls/:code/stats', requireAdmin, controller.urlStats);
  return router;
}
