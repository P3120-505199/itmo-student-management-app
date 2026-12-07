import { requireUser } from '../auth.js';
import { javaRequest } from '../api.js';
import { sendError, sendJson } from '../http.js';
import { importCsv } from './import.js';
import { exportCsv } from './export.js';

export async function handleCsv(request, response, url) {
  const path = url.pathname;
  if (path !== '/api/realtime/csv/import' && path !== '/api/realtime/csv/export') return false;
  try {
    const roles = path.endsWith('/export') ? ['USER', 'ADMIN'] : ['ADMIN'];
    const { token } = await requireUser(request, roles);
    if (path.endsWith('/import')) {
      if (request.method !== 'POST') { request.resume(); response.setHeader('Allow', 'POST'); sendError(response, 405, 'Метод не поддерживается'); return true; }
      const contentType = String(request.headers['content-type'] || '').toLowerCase().split(';', 1)[0].trim();
      if (contentType !== 'text/csv') { request.resume(); sendError(response, 415, 'Ожидается Content-Type: text/csv; charset=utf-8'); return true; }
      const report = await importCsv({ source: request, token, javaRequest });
      const status = report.httpStatus || (report.status === 'interrupted' ? 503 : 200);
      delete report.httpStatus;
      sendJson(response, status, report);
      return true;
    }
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); sendError(response, 405, 'Метод не поддерживается'); return true; }
    await exportCsv({ response, token, javaRequest });
    return true;
  } catch (error) {
    if (!response.headersSent && !response.destroyed) {
      if (path.endsWith('/import') && !request.readableEnded) request.resume();
      const status = error.status || 500;
      sendError(response, status, status >= 500 ? (status === 409 ? error.message : 'Не удалось выполнить операцию') : error.message);
    } else if (!response.destroyed) response.destroy(error);
    return true;
  }
}
