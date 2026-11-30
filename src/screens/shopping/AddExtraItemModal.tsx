/**
 * PlatoPlan - modal to add something extra to the shopping list.
 *
 * Pick an ingredient (or create a new one when it isn't in the catalogue) and
 * how many packages to buy.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, FlatList, StyleSheet } from 'react-native';
import type { Ingredient } from '../../models/types';
import { SearchBar, Stepper, IngredientFormModal } from '../../components';
import { useIngredients } from '../../hooks';
import { useI18n } from '../../i18n';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/theme';

interface AddExtraItemModalProps {
  visible: boolean;
  onClose: () => void;
  onAdd: (ingredientId: string, units: number) => Promise<void> | void;
}

export function AddExtraItemModal({ visible, onClose, onAdd }: AddExtraItemModalProps) {
  const { t, locale } = useI18n();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { ingredients, createIngredient } = useIngredients();

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [units, setUnits] = useState(1);
  const [creatingName, setCreatingName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [creatingQuick, setCreatingQuick] = useState(false);

  useEffect(() => {
    if (!visible) {
      setQuery('');
      setSelected(null);
      setUnits(1);
      setCreatingName(null);
    }
  }, [visible]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? ingredients.filter((i) => i.name.toLowerCase().includes(q)) : ingredients;
    return [...list].sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [ingredients, query, locale]);

  const typedName = query.trim().slice(0, 100);
  const exactMatch = useMemo(
    () => ingredients.find((i) => i.name.trim().toLowerCase() === typedName.toLowerCase()),
    [ingredients, typedName]
  );

  // Free text: whatever the user typed becomes a plain ingredient (units, category "Otros").
  const handleQuickAdd = async () => {
    if (!typedName || creatingQuick) return;
    if (exactMatch) {
      setSelected(exactMatch);
      setUnits(1);
      return;
    }
    setCreatingQuick(true);
    try {
      const created = await createIngredient({
        name: typedName,
        unit: 'unidades',
        purchaseFormat: { description: t('shopping.addExtraFormat'), quantity: 1 },
        category: 'Otros',
      });
      setSelected(created);
      setUnits(1);
    } catch {
      // The ingredient could not be created; the user can retry or use the full form.
    } finally {
      setCreatingQuick(false);
    }
  };

  const unitLabel = (i: Ingredient) => t(`units.${i.unit}` as any) || i.unit;

  const handleConfirm = async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      await onAdd(selected.id, units);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const format = selected?.purchaseFormat;

  return (
    <>
      <Modal visible={visible && creatingName === null} transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.overlay}>
          <View style={styles.container}>
            <Text style={styles.title}>{t('shopping.addExtraTitle')}</Text>

            {!selected ? (
              <>
                <SearchBar placeholder={t('recipes.searchIngredient')} onSearch={setQuery} />
                <FlatList
                  data={filtered}
                  keyExtractor={(i) => i.id}
                  keyboardShouldPersistTaps="handled"
                  style={styles.list}
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      style={styles.option}
                      onPress={() => { setSelected(item); setUnits(1); }}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('common.add')} ${item.name}`}
                    >
                      <Text style={styles.optionName}>{item.name}</Text>
                      <Text style={styles.optionUnit}>{unitLabel(item)}</Text>
                    </TouchableOpacity>
                  )}
                  ListEmptyComponent={
                    <View style={styles.empty}>
                      <Text style={styles.emptyText}>{t('pantry.noIngredientsFound')}</Text>
                    </View>
                  }
                />
                {typedName.length > 0 && (
                  <>
                    <TouchableOpacity
                      style={[styles.createButton, creatingQuick && { opacity: 0.6 }]}
                      onPress={handleQuickAdd}
                      disabled={creatingQuick}
                      accessibilityRole="button"
                    >
                      <Text style={styles.createButtonText}>{t('shopping.addExtraFreeText', { name: typedName })}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.secondaryAction}
                      onPress={() => setCreatingName(typedName)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.secondaryActionText}>{t('pantry.createIngredientNamed', { name: typedName })}</Text>
                    </TouchableOpacity>
                  </>
                )}
              </>
            ) : (
              <View style={styles.quantitySection}>
                <TouchableOpacity onPress={() => setSelected(null)} accessibilityRole="button" style={styles.selectedChip}>
                  <Text style={styles.selectedName}>{selected.name}  ✕</Text>
                </TouchableOpacity>
                <Text style={styles.label}>{t('shopping.addExtraHowMany')}</Text>
                <Stepper value={units} onChange={setUnits} min={1} max={999} label={t('shopping.colBuy')} />
                <Text style={styles.hint}>
                  {format?.quantity
                    ? `${units} × ${format.description} (${format.quantity} ${unitLabel(selected)})`
                    : `${units} ${unitLabel(selected)}`}
                </Text>
                <TouchableOpacity
                  style={[styles.confirmButton, saving && { opacity: 0.6 }]}
                  onPress={handleConfirm}
                  disabled={saving}
                  accessibilityRole="button"
                >
                  <Text style={styles.confirmText}>{t('shopping.addExtraConfirm')}</Text>
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity style={styles.closeButton} onPress={onClose} accessibilityRole="button">
              <Text style={styles.closeText}>{t('common.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <IngredientFormModal
        visible={visible && creatingName !== null}
        initialName={creatingName ?? ''}
        onClose={() => setCreatingName(null)}
        onCreated={(ingredient) => {
          setCreatingName(null);
          setSelected(ingredient);
          setUnits(1);
        }}
      />
    </>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: 20 },
  container: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, maxHeight: '85%' },
  title: { fontSize: 18, fontWeight: 'bold', marginBottom: 12, textAlign: 'center', color: colors.text },
  list: { maxHeight: 320 },
  option: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  optionName: { fontSize: 15, color: colors.text, flexShrink: 1 },
  optionUnit: { fontSize: 12, color: colors.textFaint },
  empty: { padding: 16, alignItems: 'center' },
  emptyText: { color: colors.textMuted },
  createButton: { marginTop: 10, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.accentSoft, alignItems: 'center' },
  createButtonText: { color: colors.accentText, fontWeight: '600' },
  secondaryAction: { marginTop: 8, padding: 8, alignItems: 'center' },
  secondaryActionText: { color: colors.textMuted, fontSize: 13 },
  quantitySection: { alignItems: 'center', gap: 12, paddingVertical: 8 },
  selectedChip: { backgroundColor: colors.card, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6 },
  selectedName: { fontSize: 15, fontWeight: '600', color: colors.text },
  label: { fontSize: 13, color: colors.textMuted },
  hint: { fontSize: 12, color: colors.textFaint },
  confirmButton: { alignSelf: 'stretch', padding: 14, borderRadius: 8, backgroundColor: colors.accent, alignItems: 'center' },
  confirmText: { color: colors.textInverse, fontWeight: '700' },
  closeButton: { marginTop: 12, padding: 14, backgroundColor: colors.card, borderRadius: 8, alignItems: 'center' },
  closeText: { color: colors.text, fontWeight: '600' },
});
