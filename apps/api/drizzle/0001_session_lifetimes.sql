ALTER TABLE "refresh_tokens"
  ADD COLUMN "issued_at" timestamp with time zone,
  ADD COLUMN "last_activity_at" timestamp with time zone,
  ADD COLUMN "absolute_ends_at" timestamp with time zone,
  ADD COLUMN "idle_lifetime_ms" bigint,
  ADD COLUMN "idle_ends_at" timestamp with time zone;

UPDATE "refresh_tokens" SET "revoked" = true;
