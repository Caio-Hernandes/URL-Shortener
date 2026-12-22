import type { Request, Response } from 'express';
import type { AnalyticsService } from './analytics-service.js';

export function createAnalyticsController(service: AnalyticsService) {
  return {
    async overview(req: Request, res: Response) {
      res.json(await service.overview(req.query));
    },
    async topUrls(req: Request, res: Response) {
      res.json(await service.topUrls(req.query));
    },
    async topDomains(req: Request, res: Response) {
      res.json(await service.topDomains(req.query));
    },
    async devices(req: Request, res: Response) {
      res.json(await service.devices(req.query));
    },
    async referrers(req: Request, res: Response) {
      res.json(await service.referrers(req.query));
    },
    async timeseries(req: Request, res: Response) {
      res.json(await service.timeseries(req.query));
    },
    async listUrls(req: Request, res: Response) {
      res.json(await service.listUrls(req.query));
    },
    async urlStats(req: Request<{ code: string }>, res: Response) {
      res.json(await service.urlStats(req.params.code, req.query));
    },
  };
}

export type AnalyticsController = ReturnType<typeof createAnalyticsController>;
