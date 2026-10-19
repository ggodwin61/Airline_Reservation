const templates = require('./data/aircraft-templates.json');
function validateTemplate(template) {
  if (!template || !/^[a-z0-9-]+$/.test(template.id) || !template.model || !template.name || !Array.isArray(template.sections)) throw new Error('Invalid aircraft template.');
  const seen = new Set();
  for (const section of template.sections) {
    if (!section.name || !['economy','premium_economy','business','first'].includes(section.fare_type || section.seat_class) || !['economy','business','first'].includes(section.seat_class) || !Array.isArray(section.widths) || section.widths.length < 2 || section.widths.length > 3 || section.widths.some(n=>!Number.isInteger(n)||n<1||n>4)) throw new Error('Invalid cabin section.');
    for (const row of section.rows) {
      if (!Number.isInteger(row.number) || row.number<1 || row.number>9999 || row.blocks.length!==section.widths.length) throw new Error('Invalid cabin row.');
      row.blocks.forEach((block,n)=>{
        if (block.length!==section.widths[n]) throw new Error('Cabin row width mismatch.');
        for (const letter of block) {
          if (letter===null) continue;
          const label = `${row.number}${letter}`;
          if (!/^[A-Z]$/.test(letter) || seen.has(label)) throw new Error('Duplicate or invalid seat label.');
          seen.add(label);
        }
      });
    }
  }
  if (seen.size!==template.capacity) throw new Error('Aircraft capacity does not match seat inventory.');
  return template;
}
function templateSeats(template) {
  validateTemplate(template);
  return template.sections.flatMap(section=>section.rows.flatMap(row=>row.blocks.flatMap(block=>block.filter(Boolean).map(letter=>({
    seat_number:`${row.number}${letter}`,seat_class:section.seat_class,cabin_name:section.name,fare_type:section.fare_type || section.seat_class
  })))));
}
for (const template of templates) validateTemplate(template);
function getTemplate(id) { return templates.find(template=>template.id===id); }
module.exports = { templates, getTemplate, templateSeats, validateTemplate };
