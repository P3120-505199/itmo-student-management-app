import { requireUser } from '../auth.js';
import { sendError, sendJson } from '../http.js';
import { listAuditEvents } from './service.js';

const TYPES = new Set([
  'STUDENT_CREATED', 'STUDENT_UPDATED', 'STUDENT_DELETED',
  'STUDENT_RESTORED', 'STUDENT_BASELINED'
]);
const PATHS = new Set(['/api/realtime/audit', '/api/realtime/audit/', '/api/audit', '/api/audit/']);

export async function handleAudit(request, response, url) {
  if (!PATHS.has(url.pathname)) return false;
  try {
    await requireUser(request, ['ADMIN']);
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      sendError(response, 405, 'Метод не поддерживается');
      return true;
    }
    const legacyPath = url.pathname.startsWith('/api/audit');
    const page = Number(url.searchParams.get('page') ?? 0);
    const size = Number(url.searchParams.get('size') ?? (legacyPath ? url.searchParams.get('limit') ?? 20 : 20));
    const offset = legacyPath && url.searchParams.has('offset')
      ? Number(url.searchParams.get('offset'))
      : page * size;
    const type = url.searchParams.get('type') || undefined;
    const actor = url.searchParams.get('actor') || undefined;
    if (!Number.isInteger(page) || page < 0 || !Number.isInteger(size) || size < 1 || size > 100 || !Number.isInteger(offset) || offset < 0 || (type && !TYPES.has(type))) {
      sendError(response, 400, 'Некорректные параметры пагинации или фильтрации');
      return true;
    }
    const result = await listAuditEvents({ page, size, offset, type, actor });
    sendJson(response, 200, legacyPath ? { ...result, limit: size } : result);
    return true;
  } catch (error) {
    sendError(response, error.status || 500, error.status ? error.message : 'Не удалось прочитать журнал');
    return true;
  }
}
