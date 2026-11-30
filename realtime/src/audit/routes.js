import { requireUser } from '../auth.js';
import { sendError, sendJson } from '../http.js';
import { listAuditEvents } from './service.js';

const TYPES = new Set(['STUDENT_CREATED', 'STUDENT_UPDATED', 'STUDENT_DELETED']);
export async function handleAudit(request, response, url) {
  if (url.pathname !== '/api/realtime/audit') return false;
  try {
    await requireUser(request, ['ADMIN']);
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); sendError(response, 405, 'Метод не поддерживается'); return true; }
    const page = Number(url.searchParams.get('page') ?? 0);
    const size = Number(url.searchParams.get('size') ?? 20);
    const type = url.searchParams.get('type') || undefined;
    const actor = url.searchParams.get('actor') || undefined;
    if (!Number.isInteger(page) || page < 0 || !Number.isInteger(size) || size < 1 || size > 100 || (type && !TYPES.has(type))) {
      sendError(response, 400, 'Некорректные параметры пагинации или фильтрации'); return true;
    }
    sendJson(response, 200, await listAuditEvents({ page, size, type, actor }));
    return true;
  } catch (error) {
    sendError(response, error.status || 500, error.status ? error.message : 'Не удалось прочитать журнал');
    return true;
  }
}
