import { create } from "zustand";
import { getDb } from "../db/client";
import {
  createAccount,
  listAccountsWithBalances,
  setAccountArchived,
  updateAccount,
  type AccountInput,
} from "../db/accountsDao";
import {
  createCategory,
  listCategories,
  moveCategory,
  setCategoryArchived,
  updateCategory,
  type CategoryInput,
} from "../db/categoriesDao";
import {
  checkBudgetAlerts,
  setBudgetLimit,
  type BudgetAlert,
  type BudgetTarget,
} from "../db/budgetsDao";
import { checkBalanceAlerts } from "../db/alertsDao";
import { sendAlerts, syncReminders } from "../notifications/service";
import { updateWidget } from "../widget/update";
import {
  createEntry,
  deleteEntry,
  moveEntry,
  restoreEntry,
  splitEntry,
  undoSplitEntry,
  updateEntry,
  type EntryInput,
  type EntrySplitPart,
  type EntrySplitResult,
} from "../db/entriesDao";
import { getSetting, setSetting } from "../db/settingsDao";
import {
  createTransfer,
  deleteTransfer,
  restoreTransfer,
  updateTransfer,
  type TransferInput,
} from "../db/transfersDao";
import {
  categorizeAdjustment,
  reconcileAccount,
  splitAdjustment,
  type SplitPart,
} from "../db/adjustmentsDao";
import {
  confirmPendingEntry,
  countPendingEntries,
  createRule,
  generatePendingEntries,
  setRuleArchived,
  skipPendingEntry,
  updateRule,
  type RecurringInput,
} from "../db/recurringDao";
import {
  addMovement,
  createGoal,
  deleteMovement,
  getTotalInGoals,
  setGoalArchived,
  updateGoal,
  type GoalInput,
  type MovementInput,
} from "../db/goalsDao";
import { monthKey, today, type ISODate } from "../lib/dates";
import type {
  AccountWithBalance,
  Category,
  Entry,
  ID,
  Transfer,
} from "../types";
import { useSettingsStore } from "./settingsStore";

/** How long the undo bar stays after a delete (decided: 5 seconds). */
export const UNDO_WINDOW_MS = 5_000;

type UndoState =
  | { kind: "entry"; entry: Entry; token: number }
  | { kind: "transfer"; transfer: Transfer; token: number }
  | { kind: "split"; split: EntrySplitResult; token: number };
// token changes on every delete, so an old timer can't dismiss a newer undo.

/** Something to tell the user right after a save (FR-7.5, FR-10.3). */
export type AppAlert =
  | { kind: "budget"; budget: BudgetAlert }
  | { kind: "balance"; account: AccountWithBalance };

interface LedgerState {
  accounts: AccountWithBalance[];
  categories: Category[];
  lastUsedAccountId: ID | null;
  /**
   * Bumped after every write and when the app returns to the foreground.
   * Screens that run their own queries (lists, totals) re-query when it changes.
   */
  dataVersion: number;
  undo: UndoState | null;
  /** Budget levels reached and balances crossed, shown one at a time after a save. */
  alerts: AppAlert[];
  /** FR-11.3: how many recurring occurrences are waiting to be confirmed. */
  pendingCount: number;
  /** FR-12.5: money held in manual goals, kept apart from account balances. */
  totalInGoals: number;

  load: () => Promise<void>;
  refresh: () => Promise<void>;
  saveAccount: (input: AccountInput, id?: ID) => Promise<ID>;
  setAccountArchived: (id: ID, archived: boolean) => Promise<void>;
  saveEntry: (input: EntryInput, id?: ID) => Promise<ID>;
  deleteEntry: (id: ID) => Promise<void>;
  /** Split an expense or income; the original keeps what the parts leave. */
  splitEntry: (
    id: ID,
    parts: EntrySplitPart[],
    keep: { categoryId: ID; note: string | null },
  ) => Promise<void>;
  /** Move an entry up (-1) or down (1) within its day. */
  moveEntry: (id: ID, direction: -1 | 1) => Promise<void>;
  saveTransfer: (input: TransferInput, id?: ID) => Promise<ID>;
  deleteTransfer: (id: ID) => Promise<void>;
  /** Returns the new adjustment's id, or null when the balance already matched. */
  reconcile: (
    accountId: ID,
    realBalance: number,
    onDate: ISODate,
  ) => Promise<ID | null>;
  categorizeAdjustment: (
    id: ID,
    categoryId: ID,
    note: string | null,
  ) => Promise<void>;
  /** Returns the signed amount still unrecorded (0 when fully explained). */
  splitAdjustment: (id: ID, parts: SplitPart[]) => Promise<number>;
  saveCategory: (
    input: CategoryInput,
    id?: ID,
    renamed?: boolean,
  ) => Promise<ID>;
  setCategoryArchived: (id: ID, archived: boolean) => Promise<void>;
  moveCategory: (id: ID, direction: -1 | 1) => Promise<void>;
  /** Set (or remove, with null) a limit from the current month onward. */
  setBudget: (target: BudgetTarget, amount: number | null) => Promise<void>;
  saveRule: (input: RecurringInput, id?: ID) => Promise<ID>;
  setRuleArchived: (id: ID, archived: boolean) => Promise<void>;
  confirmPending: (
    pendingId: ID,
    overrides?: { amount?: number; note?: string | null },
  ) => Promise<void>;
  skipPending: (pendingId: ID) => Promise<void>;
  saveGoal: (input: GoalInput, id?: ID) => Promise<ID>;
  setGoalArchived: (id: ID, archived: boolean) => Promise<void>;
  addGoalMovement: (input: MovementInput) => Promise<ID>;
  deleteGoalMovement: (id: ID) => Promise<void>;
  undoDelete: () => Promise<void>;
  dismissUndo: (token: number) => void;
  dismissAlert: () => void;
}

let undoCounter = 0;

/** In-app messages always show, even when phone notifications are off. */
function toAppAlerts(
  budgets: BudgetAlert[],
  crossed: AccountWithBalance[],
): AppAlert[] {
  return [
    ...budgets.map((budget): AppAlert => ({ kind: "budget", budget })),
    ...crossed.map((account): AppAlert => ({ kind: "balance", account })),
  ];
}

export const useLedgerStore = create<LedgerState>()((set, get) => ({
  accounts: [],
  categories: [],
  lastUsedAccountId: null,
  dataVersion: 0,
  undo: null,
  alerts: [],
  pendingCount: 0,
  totalInGoals: 0,

  load: async () => {
    const db = await getDb();
    // FR-11.2: due occurrences, including any missed while the app was closed.
    await generatePendingEntries(db, today());
    const [accounts, categories, lastUsedAccountId] = await Promise.all([
      listAccountsWithBalances(db, today()),
      listCategories(db),
      getSetting(db, "last_used_account_id"),
    ]);
    // FR-7.6 and FR-10.5: budget and balance alerts are checked whenever the app opens.
    const alerts = await checkBudgetAlerts(db, today());
    const crossed = await checkBalanceAlerts(db, accounts);
    const pendingCount = await countPendingEntries(db);
    const totalInGoals = await getTotalInGoals(db, today());
    set((s) => ({
      accounts,
      categories,
      lastUsedAccountId,
      alerts: [...s.alerts, ...toAppAlerts(alerts, crossed)],
      pendingCount,
      totalInGoals,
    }));
    void sendAlerts(db, alerts, crossed, { accounts, categories });
    void syncReminders(db, accounts, true);
    void updateWidget(db, useSettingsStore.getState().appLockEnabled);
  },

  /**
   * Recalculate balances for today's date, check budget and balance alerts,
   * and tell screens to re-query. Runs after every write and when the app
   * returns to the foreground, so alerts are checked on save and on open
   * (FR-7.6, FR-10.5).
   */
  refresh: async () => {
    const db = await getDb();
    // FR-11.2: Android usually resumes the app instead of starting it again,
    // so occurrences that came due while it sat in the background are added here.
    await generatePendingEntries(db, today());
    const accounts = await listAccountsWithBalances(db, today());
    const alerts = await checkBudgetAlerts(db, today());
    const crossed = await checkBalanceAlerts(db, accounts);
    const fresh = toAppAlerts(alerts, crossed);
    const pendingCount = await countPendingEntries(db);
    const totalInGoals = await getTotalInGoals(db, today());
    set((s) => ({
      accounts,
      dataVersion: s.dataVersion + 1,
      alerts: fresh.length > 0 ? [...s.alerts, ...fresh] : s.alerts,
      pendingCount,
      totalInGoals,
    }));
    // Phone notifications and the daily reminder text follow every save (FR-7.5, FR-10.2, FR-10.4).
    void sendAlerts(db, alerts, crossed, {
      accounts,
      categories: get().categories,
    });
    void syncReminders(db, accounts);
    // FR-14.6: the widget follows every change to balances or month spending.
    void updateWidget(db, useSettingsStore.getState().appLockEnabled);
  },

  saveAccount: async (input, id) => {
    const db = await getDb();
    let accountId: ID;
    if (id === undefined) {
      accountId = await createAccount(db, input);
    } else {
      await updateAccount(db, id, input);
      accountId = id;
    }
    await get().refresh();
    return accountId;
  },

  setAccountArchived: async (id, archived) => {
    const db = await getDb();
    await setAccountArchived(db, id, archived);
    await get().refresh();
  },

  saveEntry: async (input, id) => {
    const db = await getDb();
    let entryId: ID;
    if (id === undefined) {
      entryId = await createEntry(db, input);
    } else {
      await updateEntry(db, id, input);
      entryId = id;
    }
    // FR-2.9: the next entry defaults to the account used last.
    await setSetting(db, "last_used_account_id", input.accountId);
    set({ lastUsedAccountId: input.accountId });
    await get().refresh();
    return entryId;
  },

  deleteEntry: async (id) => {
    const db = await getDb();
    const entry = await deleteEntry(db, id);
    if (entry) set({ undo: { kind: "entry", entry, token: ++undoCounter } });
    await get().refresh();
  },

  splitEntry: async (id, parts, keep) => {
    const db = await getDb();
    const split = await splitEntry(db, id, parts, keep);
    set({ undo: { kind: "split", split, token: ++undoCounter } });
    await get().refresh();
  },

  moveEntry: async (id, direction) => {
    const db = await getDb();
    // Order only: balances, totals and alerts are unchanged, so lists just re-query.
    if (await moveEntry(db, id, direction)) {
      set((s) => ({ dataVersion: s.dataVersion + 1 }));
    }
  },

  saveTransfer: async (input, id) => {
    const db = await getDb();
    let transferId: ID;
    if (id === undefined) {
      transferId = await createTransfer(db, input);
    } else {
      await updateTransfer(db, id, input);
      transferId = id;
    }
    await get().refresh();
    return transferId;
  },

  deleteTransfer: async (id) => {
    const db = await getDb();
    const transfer = await deleteTransfer(db, id);
    if (transfer)
      set({ undo: { kind: "transfer", transfer, token: ++undoCounter } });
    await get().refresh();
  },

  reconcile: async (accountId, realBalance, onDate) => {
    const db = await getDb();
    const id = await reconcileAccount(
      db,
      accountId,
      realBalance,
      onDate,
      today(),
    );
    await get().refresh();
    return id;
  },

  categorizeAdjustment: async (id, categoryId, note) => {
    const db = await getDb();
    await categorizeAdjustment(db, id, categoryId, note);
    await get().refresh();
  },

  splitAdjustment: async (id, parts) => {
    const db = await getDb();
    const remaining = await splitAdjustment(db, id, parts);
    await get().refresh();
    return remaining;
  },

  saveCategory: async (input, id, renamed = false) => {
    const db = await getDb();
    let categoryId: ID;
    if (id === undefined) {
      categoryId = await createCategory(db, input);
    } else {
      await updateCategory(db, id, input, renamed);
      categoryId = id;
    }
    set({ categories: await listCategories(db) });
    await get().refresh();
    return categoryId;
  },

  setCategoryArchived: async (id, archived) => {
    const db = await getDb();
    await setCategoryArchived(db, id, archived);
    set({ categories: await listCategories(db) });
    await get().refresh();
  },

  moveCategory: async (id, direction) => {
    const db = await getDb();
    await moveCategory(db, id, direction);
    set({ categories: await listCategories(db) });
  },

  setBudget: async (target, amount) => {
    const db = await getDb();
    await setBudgetLimit(db, target, amount, monthKey(today()));
    await get().refresh();
  },

  saveRule: async (input, id) => {
    const db = await getDb();
    const ruleId =
      id === undefined
        ? await createRule(db, input)
        : (await updateRule(db, id, input), id);
    // A new or changed rule may already have occurrences due (FR-11.2, FR-11.7);
    // refresh adds them.
    await get().refresh();
    return ruleId;
  },

  setRuleArchived: async (id, archived) => {
    const db = await getDb();
    await setRuleArchived(db, id, archived);
    await get().refresh();
  },

  confirmPending: async (pendingId, overrides) => {
    const db = await getDb();
    await confirmPendingEntry(db, pendingId, overrides);
    await get().refresh();
  },

  skipPending: async (pendingId) => {
    const db = await getDb();
    await skipPendingEntry(db, pendingId);
    await get().refresh();
  },

  saveGoal: async (input, id) => {
    const db = await getDb();
    const goalId =
      id === undefined
        ? await createGoal(db, input)
        : (await updateGoal(db, id, input), id);
    await get().refresh();
    return goalId;
  },

  setGoalArchived: async (id, archived) => {
    const db = await getDb();
    await setGoalArchived(db, id, archived);
    await get().refresh();
  },

  addGoalMovement: async (input) => {
    const db = await getDb();
    const id = await addMovement(db, input, today());
    await get().refresh();
    return id;
  },

  deleteGoalMovement: async (id) => {
    const db = await getDb();
    await deleteMovement(db, id);
    await get().refresh();
  },

  undoDelete: async () => {
    const pending = get().undo;
    if (!pending) return;
    set({ undo: null });
    const db = await getDb();
    if (pending.kind === "entry") await restoreEntry(db, pending.entry);
    else if (pending.kind === "split") await undoSplitEntry(db, pending.split);
    else await restoreTransfer(db, pending.transfer);
    await get().refresh();
  },

  dismissUndo: (token) => {
    if (get().undo?.token === token) set({ undo: null });
  },

  dismissAlert: () => set((s) => ({ alerts: s.alerts.slice(1) })),
}));

/*
 * Helpers take plain arrays rather than being store selectors: Zustand 5
 * re-renders forever if a selector returns a new array on every call, so
 * screens read `accounts` from the store and derive these with useMemo.
 */

/** Accounts shown in pickers: not archived, in the user's order. */
export function activeAccounts(
  accounts: AccountWithBalance[],
): AccountWithBalance[] {
  return accounts.filter((a) => !a.archived);
}

/** FR-2.9: last used account if still active, otherwise the first active one. */
export function defaultAccountId(
  accounts: AccountWithBalance[],
  lastUsedAccountId: ID | null,
): ID | null {
  const active = activeAccounts(accounts);
  if (
    lastUsedAccountId !== null &&
    active.some((a) => a.id === lastUsedAccountId)
  ) {
    return lastUsedAccountId;
  }
  return active[0]?.id ?? null;
}
