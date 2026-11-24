import { customType, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// drizzle-orm 0.45 has no pg-core `bytea`, so map it by hand. pg returns a
// Buffer and PGlite a Uint8Array; both are normalised to a plain Uint8Array.
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType() {
    return "bytea";
  },
  fromDriver(value) {
    return new Uint8Array(value);
  },
});

export const boards = pgTable("boards", {
  roomId: text("room_id").primaryKey(),
  state: bytea("state").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
