-- CreateTable
CREATE TABLE "access_sources_daily" (
    "date" DATE NOT NULL,
    "device" TEXT NOT NULL,
    "referer_host" TEXT NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "access_sources_daily_pkey" PRIMARY KEY ("date","device","referer_host")
);


-- Soma os acessos que já tinham sido registrados.
INSERT INTO "access_sources_daily" ("date", "device", "referer_host", "count")
SELECT ("accessed_at" AT TIME ZONE 'America/Sao_Paulo')::date, "device", coalesce("referer_host", ''), count(*)
FROM "access_events"
WHERE "device" <> 'bot'
GROUP BY 1, 2, 3;
