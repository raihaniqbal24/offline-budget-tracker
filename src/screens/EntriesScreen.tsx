import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { FlashListRef } from "@shopify/flash-list";
import { useTranslation } from "react-i18next";
import { getDb } from "../db/client";
import { listEntries, type EntryWithDetails } from "../db/entriesDao";
import { useAppLanguage } from "../i18n/useAppLanguage";
import { parseISODate, toISODate, today, type ISODate } from "../lib/dates";
import { formatDate } from "../lib/dateLabels";
import { groupByDay } from "../lib/daySections";
import { useLedgerStore } from "../store/ledgerStore";
import { radius, spacing } from "../theme";
import { makeStyles, useTheme } from "../theme/ThemeProvider";
import type { RootStackParamList } from "../navigation/types";
import DayGroupedList, { type DayCell } from "../components/DayGroupedList";
import EmptyState from "../components/EmptyState";
import EntryRow, { signedAmount } from "../components/EntryRow";
import Fab from "../components/Fab";
import { useFocusedVersion, usePagedList } from "../hooks/usePagedList";

const PAGE_SIZE = 100;
const entryKey = (e: EntryWithDetails) => String(e.id);

type Nav = NativeStackNavigationProp<RootStackParamList>;

const entryDate = (e: EntryWithDetails) => e.occurredOn;

/**
 * All entries, newest first, grouped by day and loaded 100 at a time.
 * The calendar button jumps straight to a date, so reaching last month
 * doesn't mean scrolling through every record in between.
 */
export default function EntriesScreen() {
  const { colors, typography } = useTheme();
  const styles = useStyles();
  const { t } = useTranslation();
  const lang = useAppLanguage();
  const navigation = useNavigation<Nav>();
  const dataVersion = useFocusedVersion(useLedgerStore((s) => s.dataVersion));
  const todayDate = today();

  /** Show entries on or before this day; null = newest first. */
  const [jumpDate, setJumpDate] = useState<ISODate | null>(null);
  const listRef = useRef<FlashListRef<DayCell<EntryWithDetails>>>(null);

  const pickJumpDate = useCallback(() => {
    DateTimePickerAndroid.open({
      value: parseISODate(jumpDate ?? todayDate),
      mode: "date",
      onChange: (event, date) => {
        if (event.type === "set" && date) setJumpDate(toISODate(date));
      },
    });
  }, [jumpDate, todayDate]);

  // FR-8: search and filters open from the list header.
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={styles.headerButtons}>
          <Pressable
            onPress={pickJumpDate}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("entries.jumpToDate")}
          >
            <MaterialCommunityIcons
              name="calendar-search"
              size={26}
              color={colors.primary}
            />
          </Pressable>
          <Pressable
            onPress={() => navigation.navigate("Search")}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("search.title")}
          >
            <MaterialCommunityIcons
              name="magnify"
              size={26}
              color={colors.primary}
            />
          </Pressable>
        </View>
      ),
    });
  }, [navigation, t, pickJumpDate, colors.primary, styles]);

  // Loaded 100 at a time; after any write, what is already on screen reloads.
  const fetchPage = useCallback(
    async (limit: number, offset: number) =>
      listEntries(await getDb(), { limit, offset, onOrBefore: jumpDate }),
    [jumpDate],
  );
  const {
    items: entries,
    loading,
    hasMore,
    loadMore,
  } = usePagedList<EntryWithDetails>({
    fetchPage,
    keyOf: entryKey,
    resetKey: jumpDate ?? "latest",
    refreshKey: dataVersion,
    pageSize: PAGE_SIZE,
  });

  // A new starting date shows its first row at the top.
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [jumpDate]);

  const sections = useMemo(
    () => groupByDay(entries, entryDate, signedAmount, hasMore),
    [entries, hasMore],
  );

  const openEntry = useCallback(
    (id: number) => navigation.navigate("EntryForm", { entryId: id }),
    [navigation],
  );
  const reorderDay = useCallback(
    (date: ISODate) => navigation.navigate("ReorderDay", { date }),
    [navigation],
  );
  const renderRow = useCallback(
    (item: EntryWithDetails) => (
      <EntryRow
        entry={item}
        lang={lang}
        isUpcoming={item.occurredOn > todayDate}
        onPress={openEntry}
      />
    ),
    [lang, todayDate, openEntry],
  );

  return (
    <View style={styles.screen}>
      {jumpDate !== null ? (
        <View style={styles.jumpBar}>
          <MaterialCommunityIcons
            name="calendar-arrow-left"
            size={18}
            color={colors.primary}
          />
          <Text style={[typography.label, styles.flex]} numberOfLines={1}>
            {t("entries.showingFrom", {
              date: formatDate(jumpDate, lang, { todayDate, weekday: true }),
            })}
          </Text>
          <Pressable
            onPress={() => setJumpDate(null)}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={styles.link}>{t("entries.backToLatest")}</Text>
          </Pressable>
        </View>
      ) : null}
      {loading ? (
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      ) : entries.length === 0 ? (
        <View style={styles.emptyContainer}>
          <EmptyState
            icon="format-list-bulleted"
            title={
              jumpDate !== null
                ? t("entries.emptyBeforeTitle")
                : t("entries.emptyTitle")
            }
            body={jumpDate !== null ? undefined : t("entries.emptyBody")}
          />
        </View>
      ) : (
        <DayGroupedList
          listRef={listRef}
          sections={sections}
          keyOf={entryKey}
          renderRow={renderRow}
          onHeaderLongPress={reorderDay}
          headerLongPressHint={t("entries.reorderHint")}
          todayDate={todayDate}
          lang={lang}
          onEndReached={loadMore}
          contentContainerStyle={styles.listContent}
        />
      )}
      <Fab
        label={t("home.quickAdd")}
        onPress={() => navigation.navigate("EntryForm")}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: c.background },
  headerButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg,
    marginRight: spacing.md,
  },
  loader: { marginTop: spacing.xl },
  jumpBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  flex: { flex: 1 },
  link: { color: c.primary, fontWeight: "600" },
  listContent: { paddingBottom: 96 },
  emptyContainer: { flex: 1, justifyContent: "center" },
}));
