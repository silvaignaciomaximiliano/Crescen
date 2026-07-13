// Reorder foods-v2.json by frequency of consumption in Chile
// Items matching high-priority subtipos go first
const fs = require('fs');
const data = require('../src/data/foods-v2.json');

// Priority order: most commonly consumed in Chile first
const PRIORITY_SUBTIPOS = [
  // Proteínas más comunes
  'Pechuga', 'Huevo Entero', 'Carne Molida', 'Muslo', 'Lomo Liso', 'Salmón',
  'Posta Rosada', 'Chuleta', 'Huevo Omelette', 'Huevo Clara',
  // Carbohidratos
  'Arroz', 'Pan', 'Pasta', 'Papa', 'Avena', 'Fideos',
  // Lácteos
  'Leche', 'Yogur', 'Queso',
  // Frutas
  'Plátano', 'Manzana', 'Naranja',
  // Verduras
  'Tomate', 'Lechuga', 'Palta',
  // Preparaciones
  'Completo', 'Empanada', 'Cazuela',
];

function getPriority(item) {
  const idx = PRIORITY_SUBTIPOS.findIndex(s => 
    item.subtipo.toLowerCase().includes(s.toLowerCase())
  );
  return idx >= 0 ? idx : 999;
}

data.sort((a, b) => getPriority(a) - getPriority(b));
fs.writeFileSync('src/data/foods-v2.json', JSON.stringify(data, null, 2), 'utf8');
console.log('Reordered', data.length, 'items by Chilean frequency');
