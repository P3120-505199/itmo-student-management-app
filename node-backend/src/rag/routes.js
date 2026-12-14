import { requireUser } from '../auth.js';
import { sendError, sendJson } from '../http.js';

async function readJson(request, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) { const e = new Error('Request body is too large'); e.status = 413; throw e; }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { const e = new Error('Invalid JSON body'); e.status = 400; throw e; }
}

/**
 * POST /api/rag/index               start indexing -> 202 {jobId, status}
 * GET  /api/rag/index               recent jobs
 * GET  /api/rag/index/:jobId        status, stage, total/processed/errors, errorMessage, report
 * POST /api/rag/index/:jobId/retry  restart a failed job
 * GET  /api/rag/health              Redis / Qdrant / embedding service availability
 * Everything requires an ADMIN access token.
 */
export async function handleRag(request, response, url, runtime) {
  if (!url.pathname.startsWith('/api/rag/') && url.pathname !== '/api/rag') return false;
  try {
    await requireUser(request, ['ADMIN']);
    if (!runtime) { sendError(response, 503, 'RAG-модуль выключен (RAG_ENABLED=false)'); return true; }
    const parts = url.pathname.replace(/\/+$/, '').split('/').slice(3); // after /api/rag
    const [resource, jobId, action] = parts;

    if (resource === 'health' && request.method === 'GET' && !jobId) {
      sendJson(response, 200, await runtime.health()); return true;
    }
    if (resource === 'index' && !jobId) {
      if (request.method === 'POST') {
        const body = await readJson(request);
        sendJson(response, 202, await runtime.enqueue({ exportDir: body.exportDir, force: body.force }));
        return true;
      }
      if (request.method === 'GET') { sendJson(response, 200, { items: await runtime.store.list(20) }); return true; }
    }
    if (resource === 'index' && jobId && !action && request.method === 'GET') {
      const job = await runtime.store.get(jobId);
      if (!job) sendError(response, 404, 'Задача не найдена'); else sendJson(response, 200, job);
      return true;
    }
    if (resource === 'index' && jobId && action === 'retry' && request.method === 'POST') {
      const result = await runtime.retry(jobId);
      if (!result) sendError(response, 404, 'Задача не найдена'); else sendJson(response, 202, result);
      return true;
    }
    sendError(response, 404, 'Маршрут не найден');
    return true;
  } catch (error) {
    sendError(response, error.status || 500, error.status ? error.message : 'Ошибка RAG-модуля');
    return true;
  }
}
