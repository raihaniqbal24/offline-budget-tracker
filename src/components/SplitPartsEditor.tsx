import type { Dispatch, SetStateAction } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { categoryLabel } from "../i18n";
import type { AppLanguage } from "../lib/money";
import { parseAmount } from "../lib/money";
import { radius, spacing } from "../theme";
import { makeStyles, useTheme } from "../theme/ThemeProvider";
import type { Category, ID } from "../types";
import AmountInput from "./AmountInput";
import Button from "./Button";
import Chip from "./Chip";

/** One part being typed in: amount text, category and note. */
export interface SplitPartDraft {
  key: number;
  amountText: string;
  categoryId: ID | null;
  note: string;
}

let partKey = 0;
export const newSplitPart = (): SplitPartDraft => ({
  key: ++partKey,
  amountText: "",
  categoryId: null,
  note: "",
});

/** Parsed amounts, null where the text isn't a valid amount. */
export function parsedAmounts(parts: SplitPartDraft[]): (number | null)[] {
  return parts.map((p) => parseAmount(p.amountText));
}

/**
 * The list of parts in a split (adjustments and normal entries): each with
 * an amount, a category and a note, plus "add another part". Callers show
 * what is left over, since that means something different in each case.
 */
export default function SplitPartsEditor({
  parts,
  setParts,
  categories,
  lang,
}: {
  parts: SplitPartDraft[];
  setParts: Dispatch<SetStateAction<SplitPartDraft[]>>;
  categories: Category[];
  lang: AppLanguage;
}) {
  const { colors, typography } = useTheme();
  const styles = useStyles();
  const { t } = useTranslation();

  const updatePart = (key: number, change: Partial<SplitPartDraft>) =>
    setParts((prev) =>
      prev.map((p) => (p.key === key ? { ...p, ...change } : p)),
    );

  return (
    <>
      {parts.map((part, index) => (
        <View key={part.key} style={styles.part}>
          <View style={styles.partHeader}>
            <Text style={typography.label}>
              {t("adjustment.part", { n: index + 1 })}
            </Text>
            {parts.length > 1 ? (
              <Pressable
                onPress={() =>
                  setParts((prev) => prev.filter((p) => p.key !== part.key))
                }
                hitSlop={8}
              >
                <Text style={styles.link}>{t("adjustment.remove")}</Text>
              </Pressable>
            ) : null}
          </View>
          <AmountInput
            value={part.amountText}
            onChangeText={(v) => updatePart(part.key, { amountText: v })}
            lang={lang}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
            keyboardShouldPersistTaps="handled"
          >
            {categories.map((c) => (
              <Chip
                key={c.id}
                label={categoryLabel(c)}
                icon={c.icon}
                color={c.color}
                selected={part.categoryId === c.id}
                onPress={() => updatePart(part.key, { categoryId: c.id })}
              />
            ))}
          </ScrollView>
          <TextInput
            value={part.note}
            onChangeText={(v) => updatePart(part.key, { note: v })}
            placeholder={t("entryForm.note")}
            placeholderTextColor={colors.textMuted}
            style={styles.textInput}
            maxLength={200}
          />
        </View>
      ))}
      <Button
        label={t("adjustment.addPart")}
        variant="secondary"
        onPress={() => setParts((prev) => [...prev, newSplitPart()])}
      />
    </>
  );
}

const useStyles = makeStyles((c) => ({
  chipRow: { gap: spacing.sm },
  part: {
    padding: spacing.md,
    gap: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  partHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  link: { color: c.expense, fontWeight: "600" },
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
}));
