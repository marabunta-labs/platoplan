/**
 * End-to-end tests of the shopping list against a REAL SQLite database
 * (node:sqlite behind an expo-sqlite-shaped adapter): real migrations, real
 * repositories, real service. Covers the "extra items" feature and that the
 * regeneration/review behaviour around it keeps working.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

vi.mock('expo-sqlite', () => ({}));

import { runMigrations } from '../../database/migrations';
import { ShoppingListService } from '../shopping-list.service';
import { IngredientService } from '../ingredient.service';
import { PantryRepository } from '../../repositories/pantry.repository';
import { PlanRepository } from '../../repositories/plan.repository';
import * as recipeRepository from '../../repositories/recipe.repository';
import type { Ingredient } from '../../models/types';

function createDb() {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  // expo-sqlite accepts either one array or the params spread out.
  const norm = (params: unknown[]) =>
    (params.length === 1 && Array.isArray(params[0]) ? params[0] : params).map((p) => (p === undefined ? null : p)) as any[];
  return {
    raw,
    execAsync: async (sql: string) => { raw.exec(sql); },
    withTransactionAsync: async (cb: () => Promise<void>) => {
      raw.exec('BEGIN');
      try {
        await cb();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    runAsync: async (sql: string, ...params: unknown[]) => {
      const r = raw.prepare(sql).run(...norm(params));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getAllAsync: async (sql: string, ...params: unknown[]) => raw.prepare(sql).all(...norm(params)) as any[],
    getFirstAsync: async (sql: string, ...params: unknown[]) => (raw.prepare(sql).get(...norm(params)) as any) ?? null,
  };
}

type Db = ReturnType<typeof createDb>;

describe('shopping list on a real SQLite database', () => {
  let db: Db;
  let service: ShoppingListService;
  let ingredients: IngredientService;
  let pantry: PantryRepository;
  let eggs: Ingredient;
  let milk: Ingredient;
  let flour: Ingredient;
  let planId: string;

  const items = async (listId: string) => {
    const list = await service.getByPlanId(planId);
    expect(list?.id).toBe(listId);
    return list!.items;
  };
  const byName = (list: Awaited<ReturnType<typeof service.generate>>, ing: Ingredient) =>
    list.items.find((i) => i.ingredientId === ing.id);

  beforeEach(async () => {
    db = createDb();
    await runMigrations(db as any);
    service = new ShoppingListService(db as any);
    ingredients = new IngredientService(db as any);
    pantry = new PantryRepository(db as any);

    eggs = await ingredients.create({ name: 'Huevos', unit: 'unidades', purchaseFormat: { description: 'docena', quantity: 12 }, category: 'Lácteos y huevos' });
    milk = await ingredients.create({ name: 'Leche', unit: 'mililitros', purchaseFormat: { description: 'brik', quantity: 1000 }, category: 'Lácteos y huevos' });
    flour = await ingredients.create({ name: 'Harina', unit: 'gramos', purchaseFormat: { description: 'bolsa', quantity: 1000 }, category: 'Despensa seca' });

    const recipe = await recipeRepository.create(db as any, {
      name: 'Tortitas',
      mealType: 'comida',
      prepTime: 'rapido',
      servings: 2,
      ingredients: [
        { ingredientId: flour.id, quantity: 300 },
        { ingredientId: milk.id, quantity: 400 },
      ],
    });
    const plan = await new PlanRepository(db as any).create({ periodDays: 3, startDate: new Date(), servings: 2 });
    planId = plan.id;
    await db.runAsync(
      `INSERT INTO plan_assignments (id, plan_id, day_index, slot, recipe_id) VALUES ('a1', ?, 0, 'comida', ?)`,
      [planId, recipe.id]
    );
  });

  describe('migrations', () => {
    it('creates is_extra on a fresh database', async () => {
      const cols = await db.getAllAsync('PRAGMA table_info(shopping_list_items)');
      expect(cols.map((c) => c.name)).toContain('is_extra');
      expect((await db.getFirstAsync('PRAGMA user_version;')).user_version).toBe(8);
    });

    it('upgrades a v7 database with existing data without losing it', async () => {
      const list = await service.generate(planId);
      const before = list.items.map((i) => ({ id: i.id, units: i.purchaseUnits }));
      expect(before.length).toBe(2);

      await db.execAsync('ALTER TABLE shopping_list_items DROP COLUMN is_extra;');
      await db.execAsync('PRAGMA user_version = 7;');

      await runMigrations(db as any);

      const rows = await db.getAllAsync('SELECT id, purchase_units, is_extra FROM shopping_list_items');
      expect(rows.map((r) => ({ id: r.id, units: r.purchase_units }))).toEqual(expect.arrayContaining(before));
      expect(rows.every((r) => r.is_extra === 0)).toBe(true);
    });

    it('is idempotent', async () => {
      await runMigrations(db as any);
      await runMigrations(db as any);
      expect((await db.getFirstAsync('PRAGMA user_version;')).user_version).toBe(8);
    });
  });

  describe('plan items (regression)', () => {
    it('generates the list from recipes, not extra', async () => {
      const list = await service.generate(planId);
      expect(list.items).toHaveLength(2);
      expect(list.items.every((i) => i.isExtra === false)).toBe(true);
      // plan servings 2 / recipe servings 2 => scale 1 => 300 g flour, 400 ml milk => 1 pack each
      expect(byName(list, flour)?.purchaseUnits).toBe(1);
      expect(byName(list, milk)?.purchaseUnits).toBe(1);
    });

    it('keeps manual edits and removals when regenerating', async () => {
      const list = await service.generate(planId);
      await service.editQuantity(list.id, byName(list, flour)!.id, 5);
      await service.removeItem(list.id, byName(list, milk)!.id);

      const again = await service.regenerate(list.id);
      expect(byName(again, flour)?.purchaseUnits).toBe(5);
      expect(byName(again, milk)?.isRemoved).toBe(true);
    });

    it('confirming the pantry still deducts and recalculates', async () => {
      const list = await service.generate(planId);
      const updated = await service.confirmPantryQuantity(list.id, flour.id, 300);
      expect(byName(updated, flour)?.purchaseUnits).toBe(0);
      expect(byName(updated, flour)?.pantryQuantityDeducted).toBe(300);
    });
  });

  describe('addExtraItem', () => {
    it('adds a new ingredient as an extra, sized by its package', async () => {
      const list = await service.generate(planId);
      const updated = await service.addExtraItem(list.id, eggs.id, 2);

      const extra = byName(updated, eggs)!;
      expect(extra.isExtra).toBe(true);
      expect(extra.isManuallyEdited).toBe(true);
      expect(extra.isRemoved).toBe(false);
      expect(extra.purchaseUnits).toBe(2);
      expect(extra.totalQuantityNeeded).toBe(24);
      expect(extra.ingredient?.name).toBe('Huevos');
      expect(updated.items).toHaveLength(3);
    });

    it('persists: it is returned by a later load', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 1);
      const loaded = await items(list.id);
      expect(loaded.find((i) => i.ingredientId === eggs.id)?.isExtra).toBe(true);
    });

    it('survives regenerating the list', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 3);

      const again = await service.regenerate(list.id);
      const extra = byName(again, eggs)!;
      expect(extra).toBeDefined();
      expect(extra.isExtra).toBe(true);
      expect(extra.purchaseUnits).toBe(3);
      expect(again.items).toHaveLength(3);
    });

    it('survives regenerating several times and after unrelated pantry confirmations', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 3);
      await service.regenerate(list.id);
      await service.confirmPantryQuantity(list.id, flour.id, 100);
      const last = await service.regenerate(list.id);
      expect(byName(last, eggs)?.purchaseUnits).toBe(3);
      expect(byName(last, eggs)?.isExtra).toBe(true);
    });

    it('survives the plan being marked stale and regenerated', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 2);
      await service.markPlanModified(planId);
      const regenerated = await service.regenerate(list.id);
      expect(byName(regenerated, eggs)?.purchaseUnits).toBe(2);
    });

    it('survives re-generating through generate() on an existing list', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 2);
      // generate() on an existing list goes through update(): extras must not break it.
      const again = await service.generate(planId);
      expect(again.items.filter((i) => i.ingredientId === flour.id)).toHaveLength(1);
    });

    it('still deducts the pantry from an extra when the user confirms what they have', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 2); // 24 eggs

      const updated = await service.confirmPantryQuantity(list.id, eggs.id, 12);
      const extra = byName(updated, eggs)!;
      expect(extra.pantryQuantityDeducted).toBe(12);
      expect(extra.purchaseUnits).toBe(1);
      expect(extra.isExtra).toBe(true);
    });

    it('allows editing an extra down to 0 and keeps it across regenerate', async () => {
      const list = await service.generate(planId);
      const withExtra = await service.addExtraItem(list.id, eggs.id, 2);
      await service.editQuantity(list.id, byName(withExtra, eggs)!.id, 0);

      const again = await service.regenerate(list.id);
      expect(byName(again, eggs)?.purchaseUnits).toBe(0);
    });

    it('increments an ingredient that is already on the list from a recipe', async () => {
      const list = await service.generate(planId);
      const updated = await service.addExtraItem(list.id, flour.id, 2);

      const f = byName(updated, flour)!;
      expect(f.purchaseUnits).toBe(3); // 1 from the recipe + 2
      expect(updated.items.filter((i) => i.ingredientId === flour.id)).toHaveLength(1);

      const again = await service.regenerate(list.id);
      expect(byName(again, flour)?.purchaseUnits).toBe(3);
    });

    it('adding the same extra twice adds up, without duplicating the row', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 1);
      const updated = await service.addExtraItem(list.id, eggs.id, 2);
      expect(updated.items.filter((i) => i.ingredientId === eggs.id)).toHaveLength(1);
      expect(byName(updated, eggs)?.purchaseUnits).toBe(3);
    });

    it('caps the amount at 999', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 999);
      const updated = await service.addExtraItem(list.id, eggs.id, 999);
      expect(byName(updated, eggs)?.purchaseUnits).toBe(999);
    });

    it('restores an item the user had removed, as a manual addition', async () => {
      const list = await service.generate(planId);
      await service.removeItem(list.id, byName(list, milk)!.id);

      const updated = await service.addExtraItem(list.id, milk.id, 2);
      const m = byName(updated, milk)!;
      expect(m.isRemoved).toBe(false);
      expect(m.purchaseUnits).toBe(2);

      const again = await service.regenerate(list.id);
      expect(byName(again, milk)?.isRemoved).toBe(false);
      expect(byName(again, milk)?.purchaseUnits).toBe(2);
    });

    it('a removed extra stays removed after regenerating', async () => {
      const list = await service.generate(planId);
      const withExtra = await service.addExtraItem(list.id, eggs.id, 2);
      await service.removeItem(list.id, byName(withExtra, eggs)!.id);

      const again = await service.regenerate(list.id);
      expect(byName(again, eggs)?.isRemoved).toBe(true);
    });

    it('an extra stays on the list when a recipe later needs the same ingredient', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 1);

      const recipe2 = await recipeRepository.create(db as any, {
        name: 'Tortilla', mealType: 'cena', prepTime: 'rapido', servings: 2,
        ingredients: [{ ingredientId: eggs.id, quantity: 6 }],
      });
      await db.runAsync(
        `INSERT INTO plan_assignments (id, plan_id, day_index, slot, recipe_id) VALUES ('a2', ?, 0, 'cena', ?)`,
        [planId, recipe2.id]
      );

      const again = await service.regenerate(list.id);
      const rows = again.items.filter((i) => i.ingredientId === eggs.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].isExtra).toBe(true);
      expect(rows[0].purchaseUnits).toBeGreaterThanOrEqual(1);
    });

    it('a recipe-derived item is dropped when its recipe leaves the plan, but extras are not', async () => {
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 2);
      await db.runAsync(`DELETE FROM plan_assignments WHERE plan_id = ?`, [planId]);

      const again = await service.regenerate(list.id);
      expect(again.items.map((i) => i.ingredientId)).toEqual([eggs.id]);
    });

    it('works for a plan with no recipes at all', async () => {
      await db.runAsync(`DELETE FROM plan_assignments WHERE plan_id = ?`, [planId]);
      const list = await service.generate(planId);
      expect(list.items).toHaveLength(0);

      const updated = await service.addExtraItem(list.id, eggs.id, 1);
      expect(updated.items).toHaveLength(1);
      expect((await service.regenerate(list.id)).items).toHaveLength(1);
    });

    it('works for ingredients without a purchase format size', async () => {
      const loose = await ingredients.create({ name: 'Papel de cocina', unit: 'unidades', purchaseFormat: { description: 'unidad', quantity: 1 }, category: 'Otros' });
      const list = await service.generate(planId);
      const updated = await service.addExtraItem(list.id, loose.id, 4);
      expect(byName(updated, loose)).toMatchObject({ purchaseUnits: 4, totalQuantityNeeded: 4, isExtra: true });
      expect(byName(await service.regenerate(list.id), loose)?.purchaseUnits).toBe(4);
    });

    it('works with a pantry already holding the ingredient', async () => {
      await pantry.addOrUpdate(eggs.id, 6);
      const list = await service.generate(planId);
      await service.addExtraItem(list.id, eggs.id, 1); // 12 eggs, 6 in pantry
      const again = await service.regenerate(list.id);
      const e = byName(again, eggs)!;
      expect(e.pantryQuantityDeducted).toBe(6);
      expect(e.netQuantity).toBe(6);
      expect(e.purchaseUnits).toBe(1);
    });

    it.each([0, -3, 1.5, 1000, NaN])('rejects invalid amount %s and leaves the list untouched', async (units) => {
      const list = await service.generate(planId);
      await expect(service.addExtraItem(list.id, eggs.id, units as number)).rejects.toMatchObject({ type: 'validation' });
      expect((await service.getByPlanId(planId))!.items).toHaveLength(2);
    });

    it('rejects an unknown ingredient and an unknown list', async () => {
      const list = await service.generate(planId);
      await expect(service.addExtraItem(list.id, 'nope', 1)).rejects.toThrow('Ingredient not found');
      await expect(service.addExtraItem('no-list', eggs.id, 1)).rejects.toThrow('Shopping list not found');
    });
  });

  describe('free-text ingredients (what the modal creates)', () => {
    it('a plain "unidad" ingredient can be created and added', async () => {
      const created = await ingredients.create({
        name: 'Papel higiénico',
        unit: 'unidades',
        purchaseFormat: { description: 'unidad', quantity: 1 },
        category: 'Otros',
      });
      const list = await service.generate(planId);
      const updated = await service.addExtraItem(list.id, created.id, 6);
      expect(byName(updated, created)).toMatchObject({ purchaseUnits: 6, isExtra: true });
    });

    it('the same name cannot be created twice (the modal reuses the existing one)', async () => {
      await ingredients.create({ name: 'Papel higiénico', unit: 'unidades', purchaseFormat: { description: 'unidad', quantity: 1 }, category: 'Otros' });
      await expect(
        ingredients.create({ name: 'papel higiénico', unit: 'unidades', purchaseFormat: { description: 'unidad', quantity: 1 }, category: 'Otros' })
      ).rejects.toMatchObject({ type: 'conflict' });
    });

    it('accepts 100-character names', async () => {
      const name = 'x'.repeat(100);
      const created = await ingredients.create({ name, unit: 'unidades', purchaseFormat: { description: 'unidad', quantity: 1 }, category: 'Otros' });
      expect(created.name).toBe(name);
    });
  });

  describe('custom (recipe-based) lists', () => {
    it('can add extras and keeps them when regenerating', async () => {
      const recipe = (await recipeRepository.getAll(db as any))[0];
      const list = await service.generateCustom('custom_list_current', { [recipe.id]: 1 });
      expect(list.items.length).toBeGreaterThan(0);

      const updated = await service.addExtraItem(list.id, eggs.id, 2);
      expect(byName(updated, eggs)?.isExtra).toBe(true);

      const again = await service.regenerate(list.id);
      expect(byName(again, eggs)?.purchaseUnits).toBe(2);
      expect(again.items.length).toBe(updated.items.length);
    });

    it('confirming the pantry on a custom list keeps its recipe items', async () => {
      const recipe = (await recipeRepository.getAll(db as any))[0];
      const list = await service.generateCustom('custom_list_current', { [recipe.id]: 1 });
      const count = list.items.length;

      const updated = await service.confirmPantryQuantity(list.id, flour.id, 300);
      expect(updated.items).toHaveLength(count);
      expect(byName(updated, flour)?.purchaseUnits).toBe(0);
    });
  });
});
