import type { SQLiteDatabase } from "expo-sqlite";

/**
 * Migration 3 — the user's own order of entries within a day.
 *
 * Lists show entries newest day first and, within a day, highest day_order
 * first. Until now the order inside a day was simply the order of entry,
 * so nothing could be moved. Existing entries are numbered in that same
 * order, so every list looks exactly as it did before the update.
 *
 * New rows get one more than the day's highest number (they go on top) from
 * an AFTER INSERT trigger, so insert statements need not change; a row
 * inserted with an explicit day_order (undo, backup restore) keeps it. An
 * entry moved to another date goes on top of its new day.
 */
export const DAY_ORDER_SQL = `
ALTER TABLE entries ADD COLUMN day_order INTEGER;

UPDATE entries
   SET day_order = (
     SELECT COUNT(*) FROM entries e2
      WHERE e2.occurred_on = entries.occurred_on AND e2.id <= entries.id
   );

CREATE INDEX ix_entries_day_order ON entries (occurred_on, day_order, id);

CREATE TRIGGER trg_entries_day_order_insert
AFTER INSERT ON entries
WHEN NEW.day_order IS NULL
BEGIN
  UPDATE entries
     SET day_order = (
       SELECT COALESCE(MAX(day_order), 0) + 1 FROM entries
        WHERE occurred_on = NEW.occurred_on AND id <> NEW.id
     )
   WHERE id = NEW.id;
END;

CREATE TRIGGER trg_entries_day_order_redate
AFTER UPDATE OF occurred_on ON entries
WHEN NEW.occurred_on <> OLD.occurred_on
BEGIN
  UPDATE entries
     SET day_order = (
       SELECT COALESCE(MAX(day_order), 0) + 1 FROM entries
        WHERE occurred_on = NEW.occurred_on AND id <> NEW.id
     )
   WHERE id = NEW.id;
END;
`;

export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(DAY_ORDER_SQL);
}
