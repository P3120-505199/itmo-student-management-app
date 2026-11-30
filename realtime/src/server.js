import http from 'node:http';
import { handleCsv } from './csv/routes.js';
import { handleAudit } from './audit/routes.js';
import { sendError, sendJson } from './http.js';
import { auditRepository } from './audit/service.js';

const port = Number(process.env.REALTIME_PORT || 3002);
const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (request.method === 'GET' && url.pathname === '/health') {
      await auditRepository.ensureReady();
      sendJson(response, 200, { status: 'ok', service: 'csv-audit' });
      return;
    }
    if (await handleCsv(request, response, url)) return;
    if (await handleAudit(request, response, url)) return;
    sendError(response, 404, 'Маршрут не найден');
  } catch (error) {
    if (!response.headersSent && !response.destroyed) sendError(response, error.status || 500, error.status ? error.message : 'Внутренняя ошибка сервера');
    else if (!response.destroyed) response.destroy(error);
  }
});

server.listen(port, '0.0.0.0', () => console.log(`CSV/Audit service listening on ${port}`));
async function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
