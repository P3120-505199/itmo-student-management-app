import { createAuditRepository } from './repository.js';

const filePath = process.env.AUDIT_FILE || '/app/data/audit.jsonl';
export const auditRepository = createAuditRepository(filePath);

function normalizeEvent(input) {
  if (!input || typeof input !== 'object') throw new TypeError('Audit event must be an object');
  const eventId = input.eventId;
  const type = input.type;
  const occurredAt = input.occurredAt;
  const actor = input.actor;
  const student = input.student || input.data?.newData || input.data?.oldData || null;
  if (typeof eventId !== 'string' || !eventId.trim()) throw new TypeError('eventId is required');
  if (!['STUDENT_CREATED', 'STUDENT_UPDATED', 'STUDENT_DELETED'].includes(type)) throw new TypeError('Unsupported audit event type');
  if (typeof actor !== 'string' || !actor.trim()) throw new TypeError('actor is required');
  if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) throw new TypeError('occurredAt must be a valid date');
  if (!student || typeof student !== 'object' || !Number.isFinite(Number(student.id))) throw new TypeError('student.id is required');
  const studentSummary = {
    id: Number(student.id),
    isuId: Number.isFinite(Number(student.isuId)) ? Number(student.isuId) : null,
    fullName: typeof student.fullName === 'string' ? student.fullName : ''
  };
  return { eventId, type, occurredAt: new Date(occurredAt).toISOString(), actor, student: studentSummary };
}

export async function appendAuditEvent(event) {
  const normalized = normalizeEvent(event);
  await auditRepository.append(normalized);
  return true;
}

export function listAuditEvents(filters) { return auditRepository.list(filters); }
