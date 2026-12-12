import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { getDb } from "../db/client";
import { getEntry } from "../db/entriesDao";
import { categoryLabel } from "../i18n";
import { useAppLanguage } from "../i18n/useAppLanguage";
import { today } from "../lib/dates";
import { formatDate } from "../lib/dateLabels";
import { formatRupiah, isValidEntryAmount } from "../lib/money";
import { useLedgerStore } from "../store/ledgerStore";
import { radius, spacing } from "../theme";
import { makeStyles, useTheme } from "../theme/ThemeProvider";
import type { Entry, ID } from "../types";
import type { RootStackParamList } from "../navigation/types";
import Button from "../components/Button";
import Chip from "../components/Chip";
import KeyboardAvoider from "../components/KeyboardAvoider";
import SplitPartsEditor, {
  newSplitPart,
  parsedAmounts,
  type SplitPartDraft,
} from "../components/SplitPartsEditor";

type Props = NativeStackScreenProps<RootStackParamList, "SplitEntry">;

/**
 * Split an expense or income into several entries. The original stays (same
 * id, account, date) with what the new parts leave over; each part becomes a
 * new entry right below it in the day.
 */
export default function SplitEntryScreen({ route, navigation }: Props) {
  const { colors, typography } = useTheme();
  const styles = useStyles();
  const { t } = useTranslation();
  const lang = useAppLanguage();
  const { entryId } = route.params;

  const accounts = useLedgerStore((s) => s.accounts);
  const categories = useLedgerStore((s) => s.categories);
  const splitEntry = useLedgerStore((s) => s.splitEntry);

  const [entry, setEntry] = useState<Entry | null>(null);
  const [keepCategoryId, setKeepCategoryId] = useState<ID | null>(null);
  const [keepNote, setKeepNote] = useState("");
  const [parts, setParts] = useState<SplitPartDraft[]>(() => [
    newSplitPart(),
  ]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const found = await getEntry(await getDb(), entryId);
      if (cancelled) return;
      if (!found || found.type === "adjustment") {
        navigation.goBack();
        return;
      }
      setEntry(found);
      setKeepCategoryId(found.categoryId);
      setKeepNote(found.note ?? "");
    })();
    return () => {
      cancelled = true;
    };
  }, [entryId, navigation]);

  const type = entry?.type ?? "expense";
  // Pickers hide archived categories, except the one the entry already has (FR-6.3).
  const keepOptions = useMemo(
    () =>
      categories.filter(
        (c) =>
          c.type === type &&
          c.builtinKey === null &&
          (!c.archived || c.id === entry?.categoryId),
      ),
    [categories, type, entry?.categoryId],
  );
  const partOptions = useMemo(
    () =>
      categories.filter(
        (c) => c.type === type && c.builtinKey === null && !c.archived,
      ),
    [categories, type],
  );

  if (!entry)
    return <ActivityIndicator style={styles.loader} color={colors.primary} />;

  const amounts = parsedAmounts(parts);
  const assigned = amounts.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  const left = entry.amount - assigned;
  const accountName =
    accounts.find((a) => a.id === entry.accountId)?.name ?? "";
  const amountColor = type === "expense" ? colors.expense : colors.income;

  const save = async () => {
    setError(null);
    if (amounts.some((v) => !isValidEntryAmount(v)))
      return setError(t("adjustment.partNeedsAmount"));
    if (parts.some((p) => p.categoryId === null))
      return setError(t("adjustment.partNeedsCategory"));
    if (left <= 0)
      return setError(
        t("split.mustLeave", { amount: formatRupiah(entry.amount, lang) }),
      );
    if (keepCategoryId === null)
      return setError(t("entryForm.selectCategory"));
    setSaving(true);
    try {
      await splitEntry(
        entry.id,
        parts.map((p, i) => ({
          categoryId: p.categoryId!,
          amount: amounts[i]!,
          note: p.note,
        })),
        { categoryId: keepCategoryId, note: keepNote },
      );
      navigation.goBack();
    } catch (e) {
      setError(
        t("errors.saveFailed", { message: String((e as Error).message ?? e) }),
      );
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoider style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.card}>
          <Text style={typography.label}>
            {type === "expense" ? t("entryForm.expense") : t("entryForm.income")}
          </Text>
          <Text style={[typography.amountLarge, { color: amountColor }]}>
            {formatRupiah(entry.amount, lang)}
          </Text>
          <Text style={typography.caption}>
            {accountName} ·{" "}
            {formatDate(entry.occurredOn, lang, {
              todayDate: today(),
              weekday: true,
            })}
          </Text>
        </View>

        <Text style={typography.caption}>{t("split.hint")}</Text>

        <Text style={typography.title}>{t("split.newParts")}</Text>
        <SplitPartsEditor
          parts={parts}
          setParts={setParts}
          categories={partOptions}
          lang={lang}
        />

        <View style={styles.card}>
          <Text style={typography.title}>{t("split.stays")}</Text>
          <Text
            style={[
              typography.amount,
              left > 0 ? { color: amountColor } : styles.over,
            ]}
          >
            {left > 0
              ? formatRupiah(left, lang)
              : t("split.mustLeave", {
                  amount: formatRupiah(entry.amount, lang),
                })}
          </Text>
          <View style={styles.wrap}>
            {keepOptions.map((c) => (
              <Chip
                key={c.id}
                label={categoryLabel(c)}
                icon={c.icon}
                color={c.color}
                selected={keepCategoryId === c.id}
                onPress={() => setKeepCategoryId(c.id)}
              />
            ))}
          </View>
          <TextInput
            value={keepNote}
            onChangeText={setKeepNote}
            placeholder={t("entryForm.note")}
            placeholderTextColor={colors.textMuted}
            style={styles.textInput}
            maxLength={200}
          />
        </View>
      </ScrollView>

      <View style={styles.footer}>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label={t("split.save")} onPress={save} loading={saving} />
      </View>
    </KeyboardAvoider>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: c.background },
  loader: { marginTop: spacing.xl },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl },
  card: {
    padding: spacing.md,
    gap: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  over: { color: c.expense },
  textInput: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    fontSize: 16,
    color: c.text,
  },
  footer: {
    padding: spacing.md,
    gap: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    backgroundColor: c.surface,
  },
  error: { fontSize: 13, color: c.expense },
}));
