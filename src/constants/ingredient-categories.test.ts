import { describe, it, expect } from 'vitest';
import { canonicalCategoryName } from './ingredient-categories';

describe('canonicalCategoryName', () => {
  it('maps word-order variants of a built-in category to its built-in name', () => {
    expect(canonicalCategoryName('Huevos y lácteos')).toBe('Lácteos y huevos');
    expect(canonicalCategoryName('lacteos y huevos')).toBe('Lácteos y huevos');
  });

  it('leaves custom categories untouched', () => {
    expect(canonicalCategoryName('Limpieza')).toBe('Limpieza');
  });
});
