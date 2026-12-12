import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { getDb } from "../db/client";
import { listEntries, type EntryWithDetails } from "../db/entriesDao";
import { useAppLanguage } from "../i18n/useAppLanguage";
import { today } from "../lib/dates";
import { formatDayHeader } from "../lib/dateLabels";
import { useLedgerStore } from "../store/ledgerStore";
import { radius, spacing } from "../theme";
import { makeStyles, useTheme } from "../theme/ThemeProvider";
import type { RootStackParamList } from "../navigation/types";
import EntryRow from "../components/EntryRow";
import MoveButton from "../components/MoveButton";

type Props = NativeStackScreenProps<RootStackParamList, "ReorderDay">;

/** Far more than anyone records in a day; the day is shown whole. */
const DAY_LIMIT = 1_000;
const noop = () => {};

/**
 * One day's entries with up and down arrows, in list order. Each tap saves
 * at once, as category reordering does, so there is nothing to confirm.
 */
export default function ReorderDayScreen({ route }: Props) {
  const { colors, typography } = useTheme();
  const styles = useStyles();
  const { t } = useTranslation();
  const lang = useAppLanguage();
  const { date, entryId } = route.params;
  const dataVersion = useLedgerStore((s) => s.dataVersion);
  const moveEntry = useLedgerStore((s) => s.moveEntry);
  const todayDate = today();

  const [entries, setEntries] = useState<EntryWithDetails[] | null>(null);
  // One move at a time, so a quick double tap can't act on a stale order.
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await listEntries(await getDb(), {
        limit: DAY_LIMIT,
        range: { start: date, end: date },
      });
      if (!cancelled) setEntries(rows);
    })();
    return () => {
      cancelled = true;
    };
  }, [date, dataVersion]);

  const move = async (id: number, direction: -1 | 1) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await moveEntry(id, direction);
    } finally {
      busy.current = false;
    }
  };

  if (entries === null) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator style={styles.loader} color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={typography.title}>
        {formatDayHeader(date, todayDate, lang)}
      </Text>
      <Text style={typography.caption}>{t("reorder.hint")}</Text>
      <View style={styles.group}>
        {entries.map((entry, i) => (
          <View
            key={entry.id}
            style={[
              styles.row,
              i > 0 && styles.divider,
              entry.id === entryId && styles.highlight,
            ]}
          >
            <View style={styles.entry} pointerEvents="none">
              <EntryRow
                entry={entry}
                lang={lang}
                isUpcoming={entry.occurredOn > todayDate}
                onPress={noop}
              />
            </View>
            <MoveButton
              icon="chevron-up"
              disabled={i === 0}
              label={t("reorder.moveUp")}
              onPress={() => move(entry.id, -1)}
            />
            <MoveButton
              icon="chevron-down"
              disabled={i === entries.length - 1}
              label={t("reorder.moveDown")}
              onPress={() => move(entry.id, 1)}
            />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: c.background },
  content: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xl },
  loader: { marginTop: spacing.xl },
  group: {
    marginTop: spacing.sm,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: spacing.sm,
    backgroundColor: c.surface,
  },
  highlight: { borderLeftWidth: 4, borderLeftColor: c.primary },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  entry: { flex: 1 },
}));
