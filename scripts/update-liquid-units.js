/**
 * Update unidad from 'g'/'porcion' to 'ml' for liquid foods that users measure by volume.
 */
const fs = require('fs');
const path = require('path');

const filePath = path.resolve(__dirname, '../src/data/foods-v2.json');
const foods = JSON.parse(fs.readFileSync(filePath, 'utf8'));

// IDs to change to 'ml' — liquids the user measures by volume
const toMl = new Set([
  // Leches (currently 'g')
  'lacteo-leche-entera',
  'lacteo-leche-descremada',
  'lacteo-leche-semidescremada',
  'lacteo-leche-sin-lactosa',
  'lacteo-leche-almendras',
  'lacteo-leche-soya',
  // Leche cultivada y kéfir (bebibles, currently 'porcion')
  'lacteo-leche-cultivada',
  'lacteo-kefir',
  // Bebidas (all currently 'porcion')
  'bebida-cafe-con-leche',
  'bebida-te-con-leche',
  'bebida-leche-chocolate',
  'bebida-jugo-manzana',
  'bebida-jugo-naranja',
  'bebida-agua-mineral',
  'bebida-agua-con-gas',
  'bebida-cafe-negro',
  'bebida-cafe-espresso',
  'bebida-cafe-cortado',
  'bebida-latte',
  'bebida-cappuccino',
  'bebida-te-negro',
  'bebida-te-helado',
  'bebida-te-verde',
  'bebida-manzanilla',
  'bebida-boldo',
  'bebida-agua-hierbas',
  'bebida-jugo-durazno',
  'bebida-jugo-zanahoria',
  'bebida-jugo-pina',
  'bebida-jugo-polvo',
  'bebida-smoothie-frutas',
  'bebida-smoothie-verde',
  'bebida-limonada',
  'bebida-mote-huesillo',
  'bebida-batido-proteina',
  'bebida-cola',
  'bebida-cola-zero',
  'bebida-fantasia',
  'bebida-deportiva',
  'bebida-energetica',
  'bebida-sprite',
  'bebida-chocolate-caliente',
  'bebida-nectar-durazno',
  'bebida-chocolate-negro-liquido',
]);

let changed = 0;
for (const food of foods) {
  if (toMl.has(food.id)) {
    food.unidad = 'ml';
    changed++;
  }
}

fs.writeFileSync(filePath, JSON.stringify(foods, null, 2) + '\n', 'utf8');
console.log(`Updated ${changed} items to unidad='ml'`);
console.log(`Total items in catalog: ${foods.length}`);
