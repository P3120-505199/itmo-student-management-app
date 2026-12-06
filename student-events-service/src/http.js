export function sendJson(response, status, data) {
  if (response.headersSent || response.destroyed) return;
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

export function sendError(response, status, message, details = null) {
  sendJson(response, status, { status, message, details });
}
