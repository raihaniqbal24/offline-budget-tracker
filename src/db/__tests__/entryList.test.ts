import type { SQLiteDatabase } from "expo-sqlite";
import { createTestDb, describeDb } from "../../test/testDb";
import { createAccount } from "../accountsDao";
import { listCategories } from "../categoriesDao";
import { createEntry, listEntries, type EntryInput } from "../entriesDao";

describeDb("entry list", () => {
  let db: SQLiteDatabase;
  let cash: number;
  let food: number;

  const add = (occurredOn: string, amount = 10_000, note: string | null = null) =>
    createEntry(db, {
      type: "expense",
      amount,
      accountId: cash,
      categoryId: food,
      occurredOn,
      note,
    } satisfies EntryInput);

  beforeEach(async () => {
    db = await createTestDb();
    cash = await createAccount(db, {
      name: "Cash",
      type: "cash",
      openingBalance: 1_000_000,
      alertLine: null,
    });
    food = (await listCategories(db)).find(
      (c) => c.i18nKey === "category.starter.food",
    )!.id;
  });

  it("jumps back to a date: only entries on or before it, newest first", async () => {
    await add("2026-10-02");
    await add("2026-11-01");
    await add("2026-11-15");
    await add("2026-12-10");

    const rows = await listEntries(db, { limit: 10, onOrBefore: "2026-11-15" });
    expect(rows.map((r) => r.occurredOn)).toEqual([
      "2026-11-15",
      "2026-11-01",
      "2026-10-02",
    ]);

    const page2 = await listEntries(db, {
      limit: 1,
      offset: 1,
      onOrBefore: "2026-11-15",
    });
    expect(page2.map((r) => r.occurredOn)).toEqual(["2026-11-01"]);
  });
});
