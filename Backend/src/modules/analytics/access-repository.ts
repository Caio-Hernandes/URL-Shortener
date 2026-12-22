import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AccessEvent } from './access-event.js';

export function createAccessRepository(prisma: PrismaClient) {
  return {
    /**
     * Grava um lote e soma os totais do dia em um único comando: ou tudo entra, ou nada.
     * Só eventos realmente inseridos são somados, então reprocessar um lote não conta de novo.
     */
    async saveBatch(events: AccessEvent[]): Promise<void> {
      await prisma.$executeRaw`
        WITH inserted AS (
          INSERT INTO access_events (id, code, accessed_at, referer_host, device)
          SELECT id, code, "accessedAt", "refererHost", device
          FROM jsonb_to_recordset(${JSON.stringify(events)}::jsonb)
            AS e(id uuid, code text, "accessedAt" timestamptz, "refererHost" text, device text)
          ON CONFLICT (id) DO NOTHING
          RETURNING code, accessed_at
        )
        INSERT INTO access_daily (code, date, count)
        SELECT code, (accessed_at AT TIME ZONE 'America/Sao_Paulo')::date AS day, count(*)
        FROM inserted
        GROUP BY code, day
        ORDER BY code, day -- mesma ordem em todos os workers, para não haver deadlock
        ON CONFLICT (code, date) DO UPDATE SET count = access_daily.count + EXCLUDED.count`;
    },
  };
}

export type AccessRepository = ReturnType<typeof createAccessRepository>;
