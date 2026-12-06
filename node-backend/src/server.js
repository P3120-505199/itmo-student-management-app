import http from 'node:http';
import { config } from './config.js';
import { handleCsv } from './csv/routes.js';
import { handleAudit } from './audit/routes.js';
import { sendError, sendJson } from './http.js';
import { pool } from './db.js';
import { attachRealtime } from './realtime.js';
import { startOutboxWorker } from './outbox-worker.js';

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (request.method === 'GET' && url.pathname === '/health') {
      await pool.query('SELECT 1 FROM audit_log LIMIT 1');
      sendJson(response, 200, { status: 'ok', service: 'node-backend' });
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

const realtime = attachRealtime(server);
const stopWorker = startOutboxWorker(realtime);
server.listen(config.port, '0.0.0.0', () => console.log(`node-backend listening on ${config.port}`));

async function shutdown() {
  stopWorker();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
