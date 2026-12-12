import type { ComponentProps } from "react";
import { Pressable } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { spacing } from "../theme";
import { makeStyles, useTheme } from "../theme/ThemeProvider";

type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

/** An up or down arrow for moving an item in a user-ordered list. */
export default function MoveButton({
  icon,
  disabled,
  label,
  onPress,
}: {
  icon: IconName;
  disabled: boolean;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={styles.move}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <MaterialCommunityIcons
        name={icon}
        size={24}
        color={disabled ? colors.border : colors.primary}
      />
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  move: { padding: spacing.xs },
}));
