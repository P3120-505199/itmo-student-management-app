import { createAuditRepository } from './repository.js';
import { pool } from '../db.js';

const repository = createAuditRepository(pool);
export function listAuditEvents(filters) {
  return repository.list(filters);
}
