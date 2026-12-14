// Single configuration module of the Node.js backend (WebRTC signaling,
// Outbox worker, CSV import/export and audit API).
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) throw new Error('Missing environment variable JWT_SECRET');
if (Buffer.byteLength(jwtSecret) < 32) throw new Error('JWT_SECRET must contain at least 32 bytes');

// Shared secret of the internal Java <-> Node.js channel. It is deliberately
// NOT a JWT: an ADMIN user token must never allow acknowledging Outbox events.
const internalServiceToken = process.env.INTERNAL_SERVICE_TOKEN;
if (!internalServiceToken) throw new Error('Missing environment variable INTERNAL_SERVICE_TOKEN');
if (Buffer.byteLength(internalServiceToken) < 32) {
  throw new Error('INTERNAL_SERVICE_TOKEN must contain at least 32 bytes');
}

export const INTERNAL_TOKEN_HEADER = 'X-Internal-Service-Token';

export const config = {
  port: Number(process.env.NODE_PORT || 3001),
  jwtSecret,
  internalServiceToken,
  javaApiUrl: (process.env.JAVA_API_URL || 'http://backend:8080/web-lab-3/api').replace(/\/$/, ''),
  outboxPollMs: Number(process.env.OUTBOX_POLL_MS || 1000)
};
