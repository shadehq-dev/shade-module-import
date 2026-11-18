CREATE TABLE "import_probe_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text,
	"slug" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "import_probe_categories_slug_unique" UNIQUE("slug"),
	CONSTRAINT "import_probe_categories_published_version" CHECK ("import_probe_categories"."status" <> 'published' or "import_probe_categories"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "import_probe_categories_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"name" text,
	"slug" text
);
--> statement-breakpoint
CREATE TABLE "import_probe_categories_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"name" text,
	"slug" text
);
--> statement-breakpoint
CREATE TABLE "import_probe_categories_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"name" text,
	"slug" text
);
--> statement-breakpoint
CREATE TABLE "import_probe_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "import_probe_notes_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "import_probe_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"price" integer,
	"featured" boolean DEFAULT false NOT NULL,
	"image_id" uuid,
	"category_id" uuid,
	"body" jsonb,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "import_probe_posts_slug_unique" UNIQUE("slug"),
	CONSTRAINT "import_probe_posts_published_version" CHECK ("import_probe_posts"."status" <> 'published' or "import_probe_posts"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "import_probe_posts_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb
);
--> statement-breakpoint
CREATE TABLE "import_probe_posts_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"price" integer,
	"featured" boolean DEFAULT false NOT NULL,
	"image_id" uuid,
	"category_id" uuid,
	"body" jsonb
);
--> statement-breakpoint
CREATE TABLE "import_probe_posts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb
);
--> statement-breakpoint
ALTER TABLE "import_probe_categories" ADD CONSTRAINT "import_probe_categories_latest_version_id_import_probe_categories_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."import_probe_categories_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories" ADD CONSTRAINT "import_probe_categories_published_version_id_import_probe_categories_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."import_probe_categories_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories" ADD CONSTRAINT "import_probe_categories_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories" ADD CONSTRAINT "import_probe_categories_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories_locales" ADD CONSTRAINT "import_probe_categories_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories_versions" ADD CONSTRAINT "import_probe_categories_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories_versions" ADD CONSTRAINT "import_probe_categories_versions_parent_id_import_probe_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_categories_versions_locales" ADD CONSTRAINT "import_probe_categories_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_categories_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_notes" ADD CONSTRAINT "import_probe_notes_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_notes" ADD CONSTRAINT "import_probe_notes_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_notes_locales" ADD CONSTRAINT "import_probe_notes_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts" ADD CONSTRAINT "import_probe_posts_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts" ADD CONSTRAINT "import_probe_posts_category_id_import_probe_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."import_probe_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts" ADD CONSTRAINT "import_probe_posts_latest_version_id_import_probe_posts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."import_probe_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts" ADD CONSTRAINT "import_probe_posts_published_version_id_import_probe_posts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."import_probe_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts" ADD CONSTRAINT "import_probe_posts_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts" ADD CONSTRAINT "import_probe_posts_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts_locales" ADD CONSTRAINT "import_probe_posts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts_versions" ADD CONSTRAINT "import_probe_posts_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts_versions" ADD CONSTRAINT "import_probe_posts_versions_parent_id_import_probe_posts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts_versions" ADD CONSTRAINT "import_probe_posts_versions_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts_versions" ADD CONSTRAINT "import_probe_posts_versions_category_id_import_probe_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."import_probe_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_probe_posts_versions_locales" ADD CONSTRAINT "import_probe_posts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."import_probe_posts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_probe_categories_status_idx" ON "import_probe_categories" USING btree ("status");--> statement-breakpoint
CREATE INDEX "import_probe_categories_updated_at_idx" ON "import_probe_categories" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_categories_published_version_unique" ON "import_probe_categories" USING btree ("published_version_id") WHERE "import_probe_categories"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_categories_locales_parent_locale_unique" ON "import_probe_categories_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_categories_locales_locale_slug_unique" ON "import_probe_categories_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "import_probe_categories_versions_slug_idx" ON "import_probe_categories_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "import_probe_categories_versions_parent_idx" ON "import_probe_categories_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_categories_versions_locales_parent_locale_unique" ON "import_probe_categories_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "import_probe_categories_versions_locales_locale_slug_idx" ON "import_probe_categories_versions_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "import_probe_notes_updated_at_idx" ON "import_probe_notes" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_notes_locales_parent_locale_unique" ON "import_probe_notes_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "import_probe_posts_status_idx" ON "import_probe_posts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "import_probe_posts_updated_at_idx" ON "import_probe_posts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_posts_published_version_unique" ON "import_probe_posts" USING btree ("published_version_id") WHERE "import_probe_posts"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_posts_locales_parent_locale_unique" ON "import_probe_posts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_posts_locales_locale_slug_unique" ON "import_probe_posts_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "import_probe_posts_versions_slug_idx" ON "import_probe_posts_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "import_probe_posts_versions_parent_idx" ON "import_probe_posts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "import_probe_posts_versions_locales_parent_locale_unique" ON "import_probe_posts_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "import_probe_posts_versions_locales_locale_slug_idx" ON "import_probe_posts_versions_locales" USING btree ("locale","slug");