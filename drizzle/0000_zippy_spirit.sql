CREATE TABLE "sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"json_data" jsonb NOT NULL,
	"design_description" text,
	"embedding" vector(384),
	"created_at" timestamp DEFAULT now()
);
