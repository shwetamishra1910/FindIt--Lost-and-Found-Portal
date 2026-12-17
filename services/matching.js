function normalizeName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function nameSimilarity(first, second) {
  const a = normalizeName(first);
  const b = normalizeName(second);
  if (!a.length || !b.length) return 0;
  const aText = a.join(' ');
  const bText = b.join(' ');
  if (aText === bText) return 1;
  if (aText.includes(bText) || bText.includes(aText)) return 0.8;
  const aSet = new Set(a);
  const bSet = new Set(b);
  let shared = 0;
  aSet.forEach(word => { if (bSet.has(word)) shared += 1; });
  return (2 * shared) / (aSet.size + bSet.size);
}

function locationSimilarity(first, second) {
  if (!first || !second) return 0;
  const a = normalizeName(first).join(' ');
  const b = normalizeName(second).join(' ');
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.75;
  const words = normalizeName(first);
  return words.some(word => normalizeName(second).includes(word)) ? 0.5 : 0;
}

function matchScore(lost, found) {
  if (lost.category !== found.category) return 0;
  const name = nameSimilarity(lost.name, found.name);
  const location = locationSimilarity(lost.location, found.location);
  if (name < 0.5) return 0;
  return (name * 0.7) + (location * 0.3);
}

module.exports = { nameSimilarity, locationSimilarity, matchScore };
