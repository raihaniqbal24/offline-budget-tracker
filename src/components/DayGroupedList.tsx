import { useCallback, useMemo, type ReactElement, type Ref } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import type { ISODate } from "../lib/dates";
import type { DaySection } from "../lib/daySections";
import type { AppLanguage } from "../lib/money";
import { makeStyles } from "../theme/ThemeProvider";
import DayHeader from "./DayHeader";

/** One cell of the flattened list: a day header, or a row under it. */
export type DayCell<T> =
  | { kind: "header"; key: string; section: DaySection<T> }
  | { kind: "row"; key: string; item: T; first: boolean };

/** Flatten day sections into cells, and note where the sticky headers are. */
export function flattenSections<T>(
  sections: DaySection<T>[],
  keyOf: (item: T) => string,
): { cells: DayCell<T>[]; headerIndices: number[] } {
  const cells: DayCell<T>[] = [];
  const headerIndices: number[] = [];
  for (const section of sections) {
    headerIndices.push(cells.length);
    cells.push({ kind: "header", key: `day:${section.date}`, section });
    section.data.forEach((item, index) => {
      cells.push({
        kind: "row",
        key: `row:${keyOf(item)}`,
        item,
        first: index === 0,
      });
    });
  }
  return { cells, headerIndices };
}

interface Props<T> {
  sections: DaySection<T>[];
  keyOf: (item: T) => string;
  renderRow: (item: T) => ReactElement;
  /** Replaces the default day header (date and that day's totals). */
  renderHeader?: (section: DaySection<T>) => ReactElement;
  /** Long-press on a default day header. */
  onHeaderLongPress?: (date: ISODate) => void;
  headerLongPressHint?: string;
  todayDate: ISODate;
  lang: AppLanguage;
  onEndReached?: () => void;
  ListHeaderComponent?: ReactElement | null;
  ListEmptyComponent?: ReactElement | null;
  contentContainerStyle?: StyleProp<ViewStyle>;
  keyboardShouldPersistTaps?: "always" | "never" | "handled";
  listRef?: Ref<FlashListRef<DayCell<T>>>;
  /** Anything else rows depend on, so they redraw when it changes. */
  extraData?: unknown;
}

const cellKey = <T,>(cell: DayCell<T>) => cell.key;
const cellType = <T,>(cell: DayCell<T>) => cell.kind;

/**
 * A newest-first list grouped by day, with sticky day headers.
 *
 * Built on FlashList, which recycles rows instead of mounting one per record
 * and keeps the rows on screen in place when older pages are appended. The
 * SectionList it replaces had to measure every row it scrolled past, and
 * could throw the user back towards the top when a page landed deep in the
 * list.
 */
export default function DayGroupedList<T>({
  sections,
  keyOf,
  renderRow,
  renderHeader,
  onHeaderLongPress,
  headerLongPressHint,
  todayDate,
  lang,
  onEndReached,
  ListHeaderComponent,
  ListEmptyComponent,
  contentContainerStyle,
  keyboardShouldPersistTaps,
  listRef,
  extraData,
}: Props<T>) {
  const styles = useStyles();
  const { cells, headerIndices } = useMemo(
    () => flattenSections(sections, keyOf),
    [sections, keyOf],
  );

  const renderItem = useCallback(
    ({ item: cell }: { item: DayCell<T> }) => {
      if (cell.kind === "header") {
        return renderHeader ? (
          renderHeader(cell.section)
        ) : (
          <DayHeader
            date={cell.section.date}
            todayDate={todayDate}
            lang={lang}
            spending={cell.section.spending}
            income={cell.section.income}
            showTotals={cell.section.complete}
            onLongPress={onHeaderLongPress}
            longPressHint={headerLongPressHint}
          />
        );
      }
      return (
        <View>
          {cell.first ? null : <View style={styles.separator} />}
          {renderRow(cell.item)}
        </View>
      );
    },
    [
      renderHeader,
      renderRow,
      onHeaderLongPress,
      headerLongPressHint,
      todayDate,
      lang,
      styles,
    ],
  );

  return (
    <FlashList
      ref={listRef}
      data={cells}
      renderItem={renderItem}
      keyExtractor={cellKey}
      getItemType={cellType}
      stickyHeaderIndices={headerIndices}
      extraData={extraData}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      ListHeaderComponent={ListHeaderComponent}
      ListEmptyComponent={ListEmptyComponent}
      contentContainerStyle={contentContainerStyle}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
    />
  );
}

const useStyles = makeStyles((c) => ({
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.border,
    marginLeft: 72,
  },
}));
