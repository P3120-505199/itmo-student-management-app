import 'dotenv/config';

if (!process.env.JWT_SECRET) throw new Error('Missing environment variable JWT_SECRET');
if (Buffer.byteLength(process.env.JWT_SECRET) < 32) {
  throw new Error('JWT_SECRET must contain at least 32 bytes');
}
export const config = {
  port: Number(process.env.NODE_PORT || 3001),
  jwtSecret: process.env.JWT_SECRET,
  javaApiUrl: (process.env.JAVA_API_URL || 'http://backend:8080/web-lab-3/api').replace(/\/$/, ''),
  outboxPollMs: Number(process.env.OUTBOX_POLL_MS || 1000),
  corsOrigin: process.env.CORS_ORIGIN || '*',
  stunUrl: process.env.STUN_URL || 'stun:stun.l.google.com:19302',
  turnUrl: process.env.TURN_URL || '',
  turnUsername: process.env.TURN_USERNAME || '',
  turnCredential: process.env.TURN_CREDENTIAL || ''
};
