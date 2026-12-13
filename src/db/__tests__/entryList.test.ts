import type { SQLiteDatabase } from "expo-sqlite";
import { createTestDb, describeDb } from "../../test/testDb";
import { createAccount } from "../accountsDao";
import { listCategories } from "../categoriesDao";
import {
  createEntry,
  deleteEntry,
  listEntries,
  moveEntry,
  restoreEntry,
  splitEntry,
  undoSplitEntry,
  updateEntry,
  type EntryInput,
} from "../entriesDao";
import { listAccountsWithBalances } from "../accountsDao";
import { getSchemaVersion, runMigrations } from "../migrations";
import * as m001 from "../migrations/001_initial";
import * as m002 from "../migrations/002_record_uids";
import { exportBackup, importReplace } from "../../backup/backupDao";
import { validateBackup, type BackupFile } from "../../backup/format";

describeDb("entry list", () => {
  let db: SQLiteDatabase;
  let cash: number;
  let food: number;

  const add = (
    occurredOn: string,
    amount = 10_000,
    note: string | null = null,
  ) =>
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

  const day = async (date: string) =>
    (
      await listEntries(db, { limit: 100, range: { start: date, end: date } })
    ).map((e) => e.note);

  it("puts a new entry on top of its day", async () => {
    await add("2026-12-01", 1, "first");
    await add("2026-12-01", 1, "second");
    await add("2026-12-02", 1, "other day");
    await add("2026-12-01", 1, "third");
    expect(await day("2026-12-01")).toEqual(["third", "second", "first"]);
  });

  it("moves an entry up and down within its day only", async () => {
    await add("2026-12-01", 1, "a");
    const b = await add("2026-12-01", 1, "b");
    await add("2026-12-01", 1, "c");
    await add("2026-12-02", 1, "next day");
    // shown: c, b, a
    expect(await moveEntry(db, b, -1)).toBe(true);
    expect(await day("2026-12-01")).toEqual(["b", "c", "a"]);
    expect(await moveEntry(db, b, -1)).toBe(false); // already on top
    expect(await moveEntry(db, b, 1)).toBe(true);
    expect(await moveEntry(db, b, 1)).toBe(true);
    expect(await day("2026-12-01")).toEqual(["c", "a", "b"]);
    expect(await moveEntry(db, b, 1)).toBe(false); // already at the bottom
    expect(await day("2026-12-02")).toEqual(["next day"]);
  });

  it("still moves when two entries share a position", async () => {
    const a = await add("2026-12-01", 1, "a");
    await add("2026-12-01", 1, "b");
    await db.runAsync("UPDATE entries SET day_order = 5");
    // Tie broken by id: b shows first.
    expect(await day("2026-12-01")).toEqual(["b", "a"]);
    expect(await moveEntry(db, a, -1)).toBe(true);
    expect(await day("2026-12-01")).toEqual(["a", "b"]);
  });

  it("puts an entry moved to another date on top of that day", async () => {
    const a = await add("2026-12-01", 1, "moved");
    await add("2026-12-02", 1, "x");
    await add("2026-12-02", 1, "y");
    await updateEntry(db, a, {
      type: "expense",
      amount: 1,
      accountId: cash,
      categoryId: food,
      occurredOn: "2026-12-02",
      note: "moved",
    });
    expect(await day("2026-12-02")).toEqual(["moved", "y", "x"]);

    // Editing without changing the date keeps the position.
    const y = (await listEntries(db, { limit: 10 })).find((e) => e.note === "y")!;
    await updateEntry(db, y.id, {
      type: "expense",
      amount: 2,
      accountId: cash,
      categoryId: food,
      occurredOn: "2026-12-02",
      note: "y",
    });
    expect(await day("2026-12-02")).toEqual(["moved", "y", "x"]);
  });

  it("undo after delete puts the entry back in the same place", async () => {
    await add("2026-12-01", 1, "a");
    const b = await add("2026-12-01", 1, "b");
    await add("2026-12-01", 1, "c");
    const deleted = await deleteEntry(db, b);
    await restoreEntry(db, deleted!);
    expect(await day("2026-12-01")).toEqual(["c", "b", "a"]);
  });

  it("keeps the user's order through a backup and restore", async () => {
    await add("2026-12-01", 1, "a");
    const b = await add("2026-12-01", 1, "b");
    await add("2026-12-01", 1, "c");
    await moveEntry(db, b, -1); // b, c, a
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    const result = validateBackup(backup, await getSchemaVersion(db));
    expect(result.ok).toBe(true);
    await importReplace(db, (result as { backup: BackupFile }).backup);
    expect(await day("2026-12-01")).toEqual(["b", "c", "a"]);
  });

  it("restores a version 2 backup in the order it was always shown", async () => {
    await add("2026-12-01", 1, "a");
    await add("2026-12-01", 1, "b");
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    backup.schemaVersion = 2;
    for (const row of backup.data.entries) delete row.day_order;
    const result = validateBackup(backup, await getSchemaVersion(db));
    expect(result.ok).toBe(true);
    await importReplace(db, (result as { backup: BackupFile }).backup);
    expect(await day("2026-12-01")).toEqual(["b", "a"]);
  });
});

describeDb("migration 3 (day order)", () => {
  it("numbers existing entries so lists look exactly as before", async () => {
    const db = await createTestDb({ migrate: false });
    await m001.up(db);
    await m002.up(db);
    await db.execAsync("PRAGMA user_version = 2;");
    const account = await createAccount(db, {
      name: "Cash",
      type: "cash",
      openingBalance: 0,
      alertLine: null,
    });
    const { id: food } = (await db.getFirstAsync<{ id: number }>(
      "SELECT id FROM categories WHERE i18n_key = 'category.starter.food'",
    ))!;
    for (const [date, note] of [
      ["2026-11-01", "a"],
      ["2026-11-02", "x"],
      ["2026-11-01", "b"],
      ["2026-11-01", "c"],
    ]) {
      await db.runAsync(
        `INSERT INTO entries (type, amount, account_id, category_id, occurred_on, note)
         VALUES ('expense', 1, ?, ?, ?, ?)`,
        account,
        food,
        date,
        note,
      );
    }

    await runMigrations(db);
    const rows = await db.getAllAsync<{ note: string; day_order: number }>(
      "SELECT note, day_order FROM entries ORDER BY id",
    );
    expect(rows).toEqual([
      { note: "a", day_order: 1 },
      { note: "x", day_order: 1 },
      { note: "b", day_order: 2 },
      { note: "c", day_order: 3 },
    ]);
  });
});

describeDb("split entry", () => {
  let db: SQLiteDatabase;
  let cash: number;
  let food: number;
  let transport: number;
  let salary: number;

  beforeEach(async () => {
    db = await createTestDb();
    cash = await createAccount(db, {
      name: "Cash",
      type: "cash",
      openingBalance: 1_000_000,
      alertLine: null,
    });
    const cats = await listCategories(db);
    const byKey = (k: string) => cats.find((c) => c.i18nKey === k)!.id;
    food = byKey("category.starter.food");
    transport = byKey("category.starter.transport");
    salary = byKey("category.starter.salary");
  });

  const add = (note: string, amount: number, date = "2026-12-01") =>
    createEntry(db, {
      type: "expense",
      amount,
      accountId: cash,
      categoryId: food,
      occurredOn: date,
      note,
    });

  const dayRows = async () =>
    (
      await listEntries(db, {
        limit: 100,
        range: { start: "2026-12-01", end: "2026-12-01" },
      })
    ).map((e) => [e.note, e.amount, e.categoryId]);

  const balance = async () =>
    (await listAccountsWithBalances(db, "2026-12-31"))[0].balance;

  it("keeps what is left on the original and adds parts right below it", async () => {
    await add("before", 1_000);
    const groceries = await add("groceries", 100_000);
    await add("after", 2_000);
    const balanceBefore = await balance();

    const result = await splitEntry(
      db,
      groceries,
      [
        { categoryId: transport, amount: 30_000, note: " parking " },
        { categoryId: food, amount: 20_000, note: "" },
      ],
      { categoryId: food, note: "groceries only" },
    );

    expect(result.addedIds).toHaveLength(2);
    expect(await dayRows()).toEqual([
      ["after", 2_000, food],
      ["groceries only", 50_000, food],
      ["parking", 30_000, transport],
      [null, 20_000, food],
      ["before", 1_000, food],
    ]);
    // Same money left the account.
    expect(await balance()).toBe(balanceBefore);
  });

  it("can change the original's category, but the parts keep its type", async () => {
    const id = await add("x", 10_000);
    await expect(
      splitEntry(db, id, [{ categoryId: salary, amount: 1_000, note: null }], {
        categoryId: food,
        note: null,
      }),
    ).rejects.toThrow(/entry_category_mismatch/);
    // Rolled back: nothing changed.
    expect(await dayRows()).toEqual([["x", 10_000, food]]);

    await splitEntry(db, id, [{ categoryId: food, amount: 1_000, note: null }], {
      categoryId: transport,
      note: "x",
    });
    expect(await dayRows()).toEqual([
      ["x", 9_000, transport],
      [null, 1_000, food],
    ]);
  });

  it("refuses parts that leave nothing on the original", async () => {
    const id = await add("x", 10_000);
    const keep = { categoryId: food, note: "x" };
    await expect(
      splitEntry(db, id, [{ categoryId: food, amount: 10_000, note: null }], keep),
    ).rejects.toThrow("split_exceeds_entry");
    await expect(splitEntry(db, id, [], keep)).rejects.toThrow("no_parts");
    await expect(
      splitEntry(db, id, [{ categoryId: food, amount: 0, note: null }], keep),
    ).rejects.toThrow("invalid_amount");
  });

  it("undo removes the parts and puts the original back", async () => {
    await add("before", 1_000);
    const id = await add("groceries", 100_000);
    const balanceBefore = await balance();
    const result = await splitEntry(
      db,
      id,
      [{ categoryId: transport, amount: 30_000, note: "parking" }],
      { categoryId: transport, note: "changed" },
    );
    await undoSplitEntry(db, result);
    expect(await dayRows()).toEqual([
      ["groceries", 100_000, food],
      ["before", 1_000, food],
    ]);
    expect(await balance()).toBe(balanceBefore);
  });
});
