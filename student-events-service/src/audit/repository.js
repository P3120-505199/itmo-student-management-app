export function createAuditRepository(pool) {
  return {
    async list({ page = 0, size = 20, offset: requestedOffset, type, actor } = {}) {
      const offset = requestedOffset ?? page * size;
      const values = [type || null, actor || null];
      const count = await pool.query(`
        SELECT COUNT(*)::bigint AS total
        FROM audit_log
        WHERE ($1::text IS NULL OR action = $1)
          AND ($2::text IS NULL OR actor ILIKE '%' || $2 || '%')
      `, values);
      const rows = await pool.query(`
        SELECT event_id, student_id, actor, action, created_at,
               fullname, isuid, student_group, dormitorynumber, roomnumber,
               moveindate, isforeign, notes, version
        FROM audit_log
        WHERE ($1::text IS NULL OR action = $1)
          AND ($2::text IS NULL OR actor ILIKE '%' || $2 || '%')
        ORDER BY created_at DESC, event_id DESC
        LIMIT $3 OFFSET $4
      `, [...values, size, offset]);
      return {
        items: rows.rows.map(row => ({
          eventId: String(row.event_id),
          studentId: Number(row.student_id),
          type: row.action,
          actor: row.actor,
          occurredAt: new Date(row.created_at).toISOString(),
          student: {
            id: Number(row.student_id),
            fullName: row.fullname,
            isuId: row.isuid,
            group: row.student_group,
            dormitoryNumber: row.dormitorynumber,
            roomNumber: row.roomnumber,
            moveInDate: row.moveindate,
            isForeign: row.isforeign,
            notes: row.notes,
            version: row.version
          }
        })),
        page,
        size,
        offset,
        total: Number(count.rows[0].total)
      };
    }
  };
}
