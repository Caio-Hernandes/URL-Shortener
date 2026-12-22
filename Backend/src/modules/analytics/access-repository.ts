import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AccessEvent } from './access-event.js';
import { TIME_ZONE } from './time-zone.js';

export function createAccessRepository(prisma: PrismaClient) {
  return {
    /**
     * Grava um lote e soma os totais do dia (por link e por origem) em um único comando:
     * ou tudo entra, ou nada.
     * Só eventos realmente inseridos são somados, então reprocessar um lote não conta de novo.
     * Robôs ficam registrados em access_events, mas não entram nas somas.
     */
    async saveBatch(events: AccessEvent[]): Promise<void> {
      await prisma.$executeRaw`
        WITH inserted AS (
          INSERT INTO access_events (id, code, accessed_at, referer_host, device)
          SELECT id, code, "accessedAt", "refererHost", device
          FROM jsonb_to_recordset(${JSON.stringify(events)}::jsonb)
            AS e(id uuid, code text, "accessedAt" timestamptz, "refererHost" text, device text)
          ORDER BY id -- mesma ordem em todos os workers, para não haver deadlock
          ON CONFLICT (id) DO NOTHING
          RETURNING code, device, referer_host,
                    (accessed_at AT TIME ZONE ${TIME_ZONE})::date AS day
        ), people AS (
          SELECT * FROM inserted WHERE device <> 'bot'
        ), sources AS (
          INSERT INTO access_sources_daily (date, device, referer_host, count)
          SELECT day, device, coalesce(referer_host, ''), count(*)
          FROM people
          GROUP BY 1, 2, 3
          ORDER BY 1, 2, 3
          ON CONFLICT (date, device, referer_host)
            DO UPDATE SET count = access_sources_daily.count + EXCLUDED.count
        )
        INSERT INTO access_daily (code, date, count)
        SELECT code, day, count(*)
        FROM people
        GROUP BY code, day
        ORDER BY code, day
        ON CONFLICT (code, date) DO UPDATE SET count = access_daily.count + EXCLUDED.count`;
    },
  };
}

export type AccessRepository = ReturnType<typeof createAccessRepository>;
