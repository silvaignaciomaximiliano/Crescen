const fs = require('fs');
const csv = fs.readFileSync('foods_v2.csv', 'utf8');
const lines = csv.split('\n').filter(l => l.trim());
const header = lines[0].split(';');

const items = [];
for (let i = 1; i < lines.length; i++) {
  const parts = lines[i].split(';');
  if (parts.length < 12) continue;
  
  const aliasesRaw = parts[11] || '';
  const aliases = aliasesRaw.trim() ? aliasesRaw.trim().split('|').map(a => a.trim()).filter(Boolean) : [];
  
  items.push({
    id: parts[0].trim(),
    tipo: parts[1].trim(),
    subtipo: parts[2].trim(),
    preparacion: parts[3].trim(),
    unidad: parts[4].trim() || 'g',
    porcion_default_g: Math.round(parseFloat(parts[5]) || 100),
    kcal100: Math.round(parseFloat(parts[6]) || 0),
    prot100: Math.round(parseFloat(parts[7]) || 0),
    carb100: Math.round(parseFloat(parts[8]) || 0),
    fat100: Math.round(parseFloat(parts[9]) || 0),
    ingredientes: parts[10].trim() || '',
    aliases,
  });
}

fs.writeFileSync('src/data/foods-v2.json', JSON.stringify(items, null, 2), 'utf8');
console.log(`Generated ${items.length} items`);

// Show unique tipos
const tipos = [...new Set(items.map(i => i.tipo))].sort();
console.log('Tipos:', tipos.join(', '));
