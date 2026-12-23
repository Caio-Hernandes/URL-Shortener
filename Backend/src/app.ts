import express from 'express';
import type { Request, Response } from 'express';
import { errorHandler } from './error-handler.js';
import { createFrontendRoutes, createLinkNotFoundPage } from './frontend.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { createRateLimiter } from './lib/rate-limiter.js';
import type { Redis } from './lib/redis.js';
import { createAuth } from './modules/auth/session.js';
import { createAuthRoutes } from './modules/auth/auth-routes.js';
import { createRequireAdmin } from './modules/auth/require-admin.js';
import type { RecordAccess } from './modules/analytics/access-event.js';
import { createAnalyticsController } from './modules/analytics/analytics-controller.js';
import { createAnalyticsRepository } from './modules/analytics/analytics-repository.js';
import { createAnalyticsRoutes } from './modules/analytics/analytics-routes.js';
import { createAnalyticsService } from './modules/analytics/analytics-service.js';
import { createUrlCache } from './modules/url/url-cache.js';
import { createUrlController } from './modules/url/url-controller.js';
import { createUrlRepository } from './modules/url/url-repository.js';
import { createUrlRoutes } from './modules/url/url-routes.js';
import { createUrlService } from './modules/url/url-service.js';

type AppDependencies = {
  prisma: PrismaClient;
  redis: Redis;
  baseUrl: string;
  /** Quantos links cada IP pode criar por minuto. */
  createLimit: number;
  /** Chamada a cada link aberto. */
  recordAccess: RecordAccess;
  /** Dá acesso às rotas de administrador. */
  adminApiKey: string;
  /** Proxies na frente do servidor: de quantos aceitar o IP do visitante (X-Forwarded-For). */
  trustedProxies?: number | undefined;
  /** Pasta das páginas compiladas. Sem ela, a aplicação é só a API. */
  frontendDir?: string | undefined;
};

// Recebe as dependências prontas: os testes passam outro banco sem mudar o código.
export function createApp(dependencies: AppDependencies) {
  const {
    prisma,
    redis,
    baseUrl,
    createLimit,
    recordAccess,
    adminApiKey,
    trustedProxies = 0,
    frontendDir,
  } = dependencies;
  const service = createUrlService(createUrlRepository(prisma), createUrlCache(redis), baseUrl);
  const limitCreation = createRateLimiter(redis, { name: 'create', limit: createLimit });

  const analytics = createAnalyticsService(createAnalyticsRepository(prisma), baseUrl);
  const auth = createAuth(adminApiKey);
  const requireAdmin = createRequireAdmin(auth);
  const limitLogin = createRateLimiter(redis, { name: 'login', limit: 5 });

  const app = express();
  app.set('trust proxy', trustedProxies); // define o req.ip, usado no rate limit
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });
  app.use(createAuthRoutes({ auth, requireAdmin, limitLogin, baseUrl }));
  app.use(createAnalyticsRoutes(createAnalyticsController(analytics), requireAdmin));
  if (frontendDir) app.use(createFrontendRoutes(frontendDir)); // antes de GET /:code
  app.use(createUrlRoutes(createUrlController(service, recordAccess), limitCreation));

  if (frontendDir) app.use(createLinkNotFoundPage(frontendDir));
  app.use(errorHandler); // precisa vir depois das rotas
  return app;
}
