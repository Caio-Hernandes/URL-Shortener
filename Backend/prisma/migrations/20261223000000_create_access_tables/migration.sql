-- CreateTable
CREATE TABLE "access_events" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "accessed_at" TIMESTAMPTZ(3) NOT NULL,
    "referer_host" TEXT,
    "device" TEXT NOT NULL,

    CONSTRAINT "access_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_daily" (
    "code" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "access_daily_pkey" PRIMARY KEY ("code","date")
);

