CREATE TABLE "email_hashes" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "object_ids" (
	"object_id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usernames" (
	"username" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"released_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "server_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_refusals" (
	"space_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"author_device_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "push_refusals_space_id_record_id_version_author_device_id_pk" PRIMARY KEY("space_id","record_id","version","author_device_id")
);
--> statement-breakpoint
CREATE TABLE "record_stubs" (
	"space_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"epoch" integer NOT NULL,
	"schema_version" smallint NOT NULL,
	"format" smallint NOT NULL,
	"author_device_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"dev_seq" bigint NOT NULL,
	"prev_hash" "bytea" NOT NULL,
	"nonce" "bytea" NOT NULL,
	"signature" "bytea" NOT NULL,
	"ciphertext_hash" "bytea" NOT NULL,
	"superseded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "record_stubs_space_id_record_id_version_author_device_id_pk" PRIMARY KEY("space_id","record_id","version","author_device_id")
);
--> statement-breakpoint
CREATE TABLE "records" (
	"space_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"epoch" integer NOT NULL,
	"schema_version" smallint NOT NULL,
	"format" smallint NOT NULL,
	"author_device_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"dev_seq" bigint NOT NULL,
	"prev_hash" "bytea" NOT NULL,
	"nonce" "bytea" NOT NULL,
	"signature" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "records_space_id_record_id_pk" PRIMARY KEY("space_id","record_id")
);
--> statement-breakpoint
CREATE TABLE "space_members" (
	"space_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"server_name" text NOT NULL,
	"role" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "space_members_space_id_user_id_server_name_pk" PRIMARY KEY("space_id","user_id","server_name")
);
--> statement-breakpoint
CREATE TABLE "space_outbox" (
	"space_id" uuid NOT NULL,
	"local_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"leased_until" timestamp with time zone,
	"processed_at" timestamp with time zone,
	CONSTRAINT "space_outbox_space_id_local_id_pk" PRIMARY KEY("space_id","local_id")
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"space_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"parent_space_id" uuid,
	"revision" bigint NOT NULL,
	"epoch" integer,
	"next_seq" bigint DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transition_records" (
	"space_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	CONSTRAINT "transition_records_space_id_record_id_pk" PRIMARY KEY("space_id","record_id")
);
--> statement-breakpoint
CREATE TABLE "device_certs" (
	"user_id" text NOT NULL,
	"device_id" uuid NOT NULL,
	"certificate" "bytea" NOT NULL,
	CONSTRAINT "device_certs_user_id_device_id_pk" PRIMARY KEY("user_id","device_id")
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"user_id" text NOT NULL,
	"device_id" uuid NOT NULL,
	"public_key" "bytea" NOT NULL,
	"jkt" "bytea" NOT NULL,
	"registered_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revocation" "bytea",
	"deactivated_at" timestamp with time zone,
	"last_active_at" timestamp with time zone,
	CONSTRAINT "devices_user_id_device_id_pk" PRIMARY KEY("user_id","device_id"),
	CONSTRAINT "devices_user_public_key" UNIQUE("user_id","public_key"),
	CONSTRAINT "devices_user_jkt" UNIQUE("user_id","jkt")
);
--> statement-breakpoint
CREATE TABLE "escrow" (
	"user_id" text PRIMARY KEY NOT NULL,
	"active_pair_id" uuid,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "escrow_charges" (
	"user_id" text NOT NULL,
	"charge_id" uuid NOT NULL,
	CONSTRAINT "escrow_charges_user_id_charge_id_pk" PRIMARY KEY("user_id","charge_id")
);
--> statement-breakpoint
CREATE TABLE "escrow_pairs" (
	"user_id" text NOT NULL,
	"pair_id" uuid NOT NULL,
	"opaque_record" "bytea" NOT NULL,
	"pepper" "bytea" NOT NULL,
	CONSTRAINT "escrow_pairs_user_id_pair_id_pk" PRIMARY KEY("user_id","pair_id")
);
--> statement-breakpoint
CREATE TABLE "inbox_messages" (
	"user_id" text NOT NULL,
	"message_id" uuid NOT NULL,
	"device_id" uuid,
	"eph_pub_new" "bytea",
	"kind" text NOT NULL,
	"from_device_id" uuid,
	"ciphertext" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "inbox_messages_user_id_message_id_pk" PRIMARY KEY("user_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "inbox_offers" (
	"user_id" text NOT NULL,
	"eph_pub_new" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended" boolean DEFAULT false NOT NULL,
	"claimed_by" uuid,
	CONSTRAINT "inbox_offers_user_id_eph_pub_new_pk" PRIMARY KEY("user_id","eph_pub_new")
);
--> statement-breakpoint
CREATE TABLE "media" (
	"user_id" text NOT NULL,
	"object_id" uuid NOT NULL,
	"size_bytes" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"removed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "media_user_id_object_id_pk" PRIMARY KEY("user_id","object_id")
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"user_id" text NOT NULL,
	"family_id" uuid NOT NULL,
	"jkt" "bytea" NOT NULL,
	"device_id" uuid,
	"ends_at" timestamp with time zone,
	"token_hash" "bytea" NOT NULL,
	"revoked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "refresh_tokens_user_id_family_id_pk" PRIMARY KEY("user_id","family_id")
);
--> statement-breakpoint
CREATE TABLE "user_keys" (
	"user_id" text PRIMARY KEY NOT NULL,
	"umk_pub" "bytea" NOT NULL,
	"uek_binding" "bytea" NOT NULL,
	"backup_blob" "bytea" NOT NULL,
	"handle_claim" "bytea",
	"rotations" "bytea"[] DEFAULT '{}' NOT NULL,
	"last_rotation" jsonb
);
--> statement-breakpoint
CREATE TABLE "user_outbox" (
	"user_id" text NOT NULL,
	"local_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"leased_until" timestamp with time zone,
	"processed_at" timestamp with time zone,
	CONSTRAINT "user_outbox_user_id_local_id_pk" PRIMARY KEY("user_id","local_id")
);
--> statement-breakpoint
CREATE TABLE "user_spaces" (
	"user_id" text NOT NULL,
	"space_id" uuid NOT NULL,
	CONSTRAINT "user_spaces_user_id_space_id_pk" PRIMARY KEY("user_id","space_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"user_id" text PRIMARY KEY NOT NULL,
	"email_hash" text NOT NULL,
	"opaque_record" "bytea",
	"version" integer NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "record_stubs_space_seq" ON "record_stubs" USING btree ("space_id","seq");--> statement-breakpoint
CREATE INDEX "record_stubs_space_dev_seq" ON "record_stubs" USING btree ("space_id","author_device_id","dev_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "records_space_seq" ON "records" USING btree ("space_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "records_space_dev_seq" ON "records" USING btree ("space_id","author_device_id","dev_seq");--> statement-breakpoint
CREATE INDEX "space_outbox_pending" ON "space_outbox" USING btree ("local_id") WHERE "space_outbox"."processed_at" is null;--> statement-breakpoint
CREATE INDEX "inbox_messages_device" ON "inbox_messages" USING btree ("user_id","device_id","message_id");--> statement-breakpoint
CREATE INDEX "inbox_messages_offer" ON "inbox_messages" USING btree ("user_id","eph_pub_new","message_id");--> statement-breakpoint
CREATE INDEX "user_outbox_pending" ON "user_outbox" USING btree ("local_id") WHERE "user_outbox"."processed_at" is null;