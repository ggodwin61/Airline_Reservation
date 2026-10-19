async function recordAudit(db, actorId, action, entity, target) {
  await db.prepare('INSERT INTO admin_audit(actor_id, action, entity, target) VALUES (?, ?, ?, ?)')
    .run(actorId, action, entity, String(target));
}
module.exports = { recordAudit };
