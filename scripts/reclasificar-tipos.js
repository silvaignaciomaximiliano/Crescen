/**
 * Reclasifica el campo `tipo` de foods-v2.json al nuevo vocabulario cerrado.
 * Criterio: la categoría corresponde al ALIMENTO, no a su preparación ni formato.
 */
const fs = require('fs');
const foods = require('../src/data/foods-v2.json');

const VALID_TIPOS = [
  'Carne', 'Pescado y mariscos', 'Huevo', 'Lácteo', 'Fruta', 'Verdura',
  'Cereal', 'Legumbre', 'Fruto seco', 'Grasa', 'Bebida', 'Alcohol',
  'Preparación', 'Snack', 'Azúcar y dulces',
];

function classify(item) {
  const id = item.id;

  // Explicit overrides for resolved dudosos
  if (id === 'grasa-azucar' || id === 'grasa-miel' || id === 'grasa-mermelada' || id === 'grasa-ketchup') return 'Azúcar y dulces';
  if (id === 'grasa-palta-molida') return 'Fruta';
  if (id === 'carbo-hummus') return 'Legumbre';
  if (id === 'vegetal-whey') return 'Lácteo';
  if (id === 'vegetal-proteina-vegana') return 'Legumbre';
  if (id === 'bebida-chocolate-caliente' || id === 'bebida-leche-chocolate') return 'Bebida';
  if (id === 'snack-frutos-secos-mix') return 'Fruto seco';

  // Carne: pollo, vacuno, cerdo, pavo, embutidos
  if (id.startsWith('pollo-') || id.startsWith('vacuno-') || id.startsWith('cerdo-') || id.startsWith('pavo-') || id.startsWith('embutido-')) return 'Carne';

  // Pescado y mariscos
  if (id.startsWith('pescado-') || id.startsWith('mariscos-')) return 'Pescado y mariscos';

  // Huevo
  if (id.startsWith('huevo-')) return 'Huevo';

  // Lácteo
  if (id.startsWith('lacteo-')) return 'Lácteo';

  // Fruta (including palta — it's a fruit)
  if (id.startsWith('fruta-')) return 'Fruta';

  // Verdura
  if (id.startsWith('verdura-')) return 'Verdura';

  // Preparación (platos compuestos)
  if (id.startsWith('plato-')) return 'Preparación';

  // Snack (postres y dulces procesados)
  if (id.startsWith('snack-')) return 'Snack';

  // Alcohol
  if (id.startsWith('bebida-') && item.tipo === 'Bebida Alcohólica') return 'Alcohol';

  // Bebida
  if (id.startsWith('bebida-')) return 'Bebida';

  // Fruto seco: nuts, seeds, nut butters
  if (/grasa-(almendras|nueces|mani|pistachos|avellanas|castanas|frutos-secos|mantequilla-mani|mantequilla-almendras|semillas)/.test(id)) return 'Fruto seco';

  // Grasa: oils, butter, margarine, mayo, mustard, sauces (not sweet ones)
  if (id.startsWith('grasa-')) return 'Grasa';

  // Legumbre: beans, lentils, chickpeas, tofu, soy, edamame
  if (/carbo-(lentejas|porotos|garbanzos|arvejas|habas)/.test(id)) return 'Legumbre';
  if (id.startsWith('vegetal-')) return 'Legumbre';

  // Cereal: everything else with carbo- prefix (grains, bread, pasta, etc.)
  if (id.startsWith('carbo-')) return 'Cereal';

  // Fallback — should not happen
  return '⚠️_UNCLASSIFIED_' + item.tipo;
}

// Apply reclassification
let changed = 0;
for (const item of foods) {
  const newTipo = classify(item);
  if (!VALID_TIPOS.includes(newTipo)) {
    console.error(`INVALID TIPO: ${newTipo} for ${item.id}`);
    process.exit(1);
  }
  if (item.tipo !== newTipo) {
    changed++;
  }
  item.tipo = newTipo;
}

// Validate: no unclassified
const tipos = [...new Set(foods.map(f => f.tipo))].sort();
console.log('Categories used:', tipos.join(', '));
console.log('Changed:', changed, '/', foods.length);

// Distribution
const dist = {};
foods.forEach(f => { dist[f.tipo] = (dist[f.tipo] || 0) + 1; });
Object.entries(dist).sort((a, b) => b[1] - a[1]).forEach(([t, c]) => console.log(`  ${t}: ${c}`));

// Write
fs.writeFileSync('src/data/foods-v2.json', JSON.stringify(foods, null, 2), 'utf8');
console.log('\nWritten to src/data/foods-v2.json');
