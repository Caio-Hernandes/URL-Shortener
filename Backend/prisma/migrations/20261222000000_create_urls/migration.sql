-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "urls" (
    "code" TEXT NOT NULL,
    "original_url" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "urls_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE UNIQUE INDEX "urls_original_url_key" ON "urls"("original_url");


-- Escrito à mão: o schema do Prisma não representa sequences avulsas nem CHECK.

-- Número que o Sqids transforma em código. É usado e descartado: só o código é salvo.
CREATE SEQUENCE "url_number_seq";

ALTER TABLE "urls"
  ADD CONSTRAINT "urls_code_check"
    CHECK ("code" ~ '^[0-9A-Za-z]+$'),
  -- O limite de tamanho também garante que a URL caiba no índice único.
  ADD CONSTRAINT "urls_original_url_check"
    CHECK ("original_url" ~ '^https?://' AND length("original_url") <= 2048);
