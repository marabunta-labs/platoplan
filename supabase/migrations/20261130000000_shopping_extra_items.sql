-- Marks shopping list items the user added by hand (not derived from recipes).
ALTER TABLE platoplan.shopping_list_items
  ADD COLUMN IF NOT EXISTS is_extra BOOLEAN NOT NULL DEFAULT false;
