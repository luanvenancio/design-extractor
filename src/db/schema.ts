import {
  pgTable,
  text,
  timestamp,
  uuid,
  jsonb,
  vector,
} from "drizzle-orm/pg-core";

export const sites = pgTable("sites", {
  id: uuid("id").primaryKey().defaultRandom(),
  url: text("url").notNull(),
  jsonData: jsonb("json_data").notNull(),
  designDescription: text("design_description"),
  embedding: vector("embedding", { dimensions: 384 }),
  createdAt: timestamp("created_at").defaultNow(),
});
