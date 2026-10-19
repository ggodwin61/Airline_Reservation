const { validateTemplate } = require('./aircraft-templates');
// Infer a schematic from existing seat labels; never rename seats or invent inventory.
function cabinLayout(seats, profile = null) {
  if (profile) return configuredCabin(seats, profile);
  const parsed = seats.map(seat => ({ seat, match: /^([1-9]\d{0,3})([A-F])$/i.exec(seat.seat_number) }));
  if (!parsed.length || parsed.some(item => !item.match)) return null;
  const letters = [...new Set(parsed.map(item => item.match[2].toUpperCase()))].sort();
  const configurations = { AB: 1, ABCD: 2, ABCDEF: 3 };
  const split = configurations[letters.join('')];
  if (!split) return null;
  const rows = new Map();
  for (const { seat, match } of parsed) {
    const number = Number(match[1]);
    if (!rows.has(number)) rows.set(number, new Map());
    const row = rows.get(number);
    const letter = match[2].toUpperCase();
    if (row.has(letter)) return null;
    row.set(letter, seat);
  }
  const result = { letters, split, description: `${split}–${letters.length - split}`, rows: [...rows].sort(([a], [b]) => a - b).map(([number, row]) => ({ number, seats: letters.map(letter => row.get(letter) || null) })) };
  result.sections = [{ name: 'Cabin', description: result.description, widths: [split, letters.length-split], rows: result.rows.map(row=>({number:row.number, blocks:[row.seats.slice(0,split),row.seats.slice(split)]})) }];
  return result;
}
function configuredCabin(seats, profile) {
  try { validateTemplate(profile); } catch { return null; }
  const inventory = new Map(seats.map(seat=>[seat.seat_number,seat]));
  if (inventory.size !== profile.capacity) return null;
  let matched=0;
  const sections=profile.sections.map(section=>({
    name:section.name, widths:section.widths, description:section.widths.join('–'),
    rows:section.rows.map(row=>({number:row.number, blocks:row.blocks.map(block=>block.map(letter=>{
      if (!letter) return null;
      const seat=inventory.get(`${row.number}${letter}`);
      if (seat && seat.seat_class===section.seat_class) matched++;
      return seat ? {...seat,cabin_name:section.name} : null;
    }))}))
  }));
  if (matched!==profile.capacity) return null;
  return { name:profile.name, source_url:profile.source_url, checked_on:profile.checked_on, description:'Twin aisle', configured:true, sections };
}
module.exports = { cabinLayout };
