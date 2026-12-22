import express from 'express';
import type { Request, Response } from 'express';
import { createUrlController } from './modules/url/url-controller.js';
import { errorHandler } from './error-handler.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { createUrlRepository } from './modules/url/url-repository.js';
import { createUrlRoutes } from './modules/url/url-routes.js';
import { createUrlService } from './modules/url/url-service.js';

// Recebe as dependências prontas: os testes passam outro banco sem mudar o código.
export function createApp({ prisma, baseUrl }: { prisma: PrismaClient; baseUrl: string }) {
  const service = createUrlService(createUrlRepository(prisma), baseUrl);

  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });
  app.use(createUrlRoutes(createUrlController(service)));

  app.use(errorHandler); // precisa vir depois das rotas
  return app;
}
