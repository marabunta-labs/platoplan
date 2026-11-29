import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import type { ShoppingListItem } from '../models/types';
import { useI18n } from '../i18n';
import { useTheme } from '../context/ThemeContext';
import type { ThemeColors } from '../constants/theme';
import { categoryPresentation } from '../constants/ingredient-categories';

/** Column widths shared by the header and every row so the table lines up. */
export const TABLE_COLS = { need: 76, have: 64, buy: 92, ok: 36 } as const;

export interface ShoppingRowProps {
  item: ShoppingListItem;
  reviewed: boolean;
  /**
   * The tick: the user confirms this line as reviewed, with the pantry amount
   * typed and, if they changed it with +/-, the packages to buy. Editing alone
   * never counts as reviewed.
   */
  onConfirm: (available: number, buyOverride: number | null) => void;
  /** Tapping the name opens the "used in..." sheet. */
  onInfo: () => void;
}

/** Header line of the table (columns). */
export const ShoppingTableHeader: React.FC = () => {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.headerRow}>
      <Text style={[styles.headerCell, { flex: 1 }]}>{t('shopping.colIngredient')}</Text>
      <Text style={[styles.headerCell, { width: TABLE_COLS.need }]}>{t('shopping.colNeed')}</Text>
      <Text style={[styles.headerCell, { width: TABLE_COLS.have }]}>{t('shopping.colHave')}</Text>
      <Text style={[styles.headerCell, { width: TABLE_COLS.buy, textAlign: 'center' }]}>{t('shopping.colBuy')}</Text>
      <View style={{ width: TABLE_COLS.ok }} />
    </View>
  );
};

/** One ingredient = one line of the shopping table. */
export const ShoppingRow: React.FC<ShoppingRowProps> = ({ item, reviewed, onConfirm, onInfo }) => {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [haveText, setHaveText] = useState(String(item.pantryQuantityDeducted));
  // Packages chosen with +/- but not confirmed yet.
  const [buyDraft, setBuyDraft] = useState<number | null>(null);

  // Keep the drafts in sync when the item is recalculated (e.g. after confirming).
  useEffect(() => {
    setHaveText(String(item.pantryQuantityDeducted));
    setBuyDraft(null);
  }, [item.pantryQuantityDeducted, item.purchaseUnits]);

  const name = item.ingredient?.name ?? item.ingredientId;
  const categoryName = item.ingredient?.categories?.[0] ?? item.ingredient?.category ?? t('shopping.otherCategory');
  const unit = item.ingredient?.unit ? (t(`units.${item.ingredient.unit}` as any) || item.ingredient.unit) : '';
  const packageSize = item.ingredient?.purchaseFormat?.quantity ?? 0;

  const have = Math.max(0, Number(haveText.replace(',', '.')) || 0);
  const haveDirty = have !== item.pantryQuantityDeducted;
  const totalPackages = packageSize > 0 ? Math.ceil(item.totalQuantityNeeded / packageSize) : item.totalQuantityNeeded;
  // While the user is typing a new pantry amount, show what it would mean; otherwise the saved figure.
  const typedNet = Math.max(0, item.totalQuantityNeeded - have);
  const typedPackages = packageSize > 0 ? Math.ceil(typedNet / packageSize) : typedNet;
  const buy = buyDraft ?? (haveDirty ? typedPackages : item.purchaseUnits);
  // Something was edited and is waiting for the tick.
  const dirty = haveDirty || (buyDraft !== null && buyDraft !== item.purchaseUnits);

  const commit = () => onConfirm(have, buyDraft !== null && buyDraft !== typedPackages ? buyDraft : null);
  const step = (delta: number) => {
    if (buy + delta >= 0) setBuyDraft(buy + delta);
  };

  return (
    <View style={[styles.row, reviewed && styles.rowReviewed]} accessibilityLabel={name}>
      <TouchableOpacity style={styles.nameCell} onPress={onInfo} accessibilityRole="button" accessibilityLabel={`${t('shopping.usedIn')} ${name}`}>
        <Text style={styles.name} numberOfLines={2}>{categoryPresentation(categoryName).emoji} {name}</Text>
      </TouchableOpacity>

      <View style={{ width: TABLE_COLS.need }}>
        <Text style={styles.cellMain}>{item.totalQuantityNeeded} {unit}</Text>
        {packageSize > 0 && (
          <Text style={styles.cellSub}>
            {totalPackages} {t('shopping.packShort')} × {packageSize}
          </Text>
        )}
      </View>

      <View style={{ width: TABLE_COLS.have }}>
        <TextInput
          value={haveText}
          onChangeText={(text) => { setHaveText(text); setBuyDraft(null); }}
          keyboardType="decimal-pad"
          selectTextOnFocus
          style={[styles.haveInput, dirty && styles.haveInputDirty]}
          accessibilityLabel={`${t('shopping.colHave')} ${name}`}
        />
      </View>

      <View style={[styles.buyCell, { width: TABLE_COLS.buy }]}>
        <TouchableOpacity onPress={() => step(-1)} style={styles.stepBtn} disabled={buy <= 0} accessibilityRole="button" accessibilityLabel={`− ${name}`}>
          <Text style={styles.stepText}>−</Text>
        </TouchableOpacity>
        <Text style={[styles.buyValue, buy <= 0 ? styles.buyNone : styles.buyYes]}>{buy}</Text>
        <TouchableOpacity onPress={() => step(1)} style={styles.stepBtn} accessibilityRole="button" accessibilityLabel={`+ ${name}`}>
          <Text style={styles.stepText}>+</Text>
        </TouchableOpacity>
      </View>

      <View style={{ width: TABLE_COLS.ok, alignItems: 'center' }}>
        <TouchableOpacity
          onPress={commit}
          style={[styles.okBtn, reviewed && !dirty && styles.okBtnDone, dirty && styles.okBtnPending]}
          accessibilityRole="button"
          accessibilityLabel={`${t('shopping.rowConfirm')} ${name}`}
        >
          <Text style={[styles.okText, reviewed && !dirty && { color: colors.successText }, dirty && { color: colors.accentText }]}>✓</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 8, paddingVertical: 6, backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
  headerCell: { fontSize: 10, fontWeight: '700', color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.4 },

  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowReviewed: { backgroundColor: colors.surface },
  nameCell: { flex: 1, paddingRight: 6 },
  name: { fontSize: 14, fontWeight: '600', color: colors.text },
  cellMain: { fontSize: 13, color: colors.text },
  cellSub: { fontSize: 10, color: colors.textFaint, marginTop: 1 },

  haveInput: { borderWidth: 1, borderColor: colors.border, borderRadius: 6, backgroundColor: colors.inputBg, color: colors.text, fontSize: 14, paddingVertical: 4, paddingHorizontal: 4, textAlign: 'center', width: 56 },
  haveInputDirty: { borderColor: colors.warning, backgroundColor: colors.warningBg },

  buyCell: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  stepBtn: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 16, fontWeight: '600', color: colors.text },
  buyValue: { fontSize: 16, fontWeight: '800', minWidth: 22, textAlign: 'center' },
  buyYes: { color: colors.accent },
  buyNone: { color: colors.successText },

  okBtn: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  okBtnPending: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  okBtnDone: { backgroundColor: colors.successBg, borderColor: colors.success },
  okText: { fontSize: 15, fontWeight: '800', color: colors.textMuted },
});
