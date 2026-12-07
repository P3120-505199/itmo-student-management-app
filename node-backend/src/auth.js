import jwt from 'jsonwebtoken';
import { config } from './config.js';

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

/** Bearer header wins; otherwise the HttpOnly access_token cookie issued by Java is used. */
export function extractAccessToken(headers) {
  const raw = headers.authorization || '';
  if (raw.startsWith('Bearer ')) return raw.slice(7);
  const cookie = (headers.cookie || '').split(';').map(x => x.trim())
    .find(x => x.startsWith('access_token='))?.slice('access_token='.length);
  if (!cookie) return '';
  try { return decodeURIComponent(cookie); } catch { return ''; }
}

/** Verifies the HS256 access JWT issued by the Java backend. Throws an error with .status = 401. */
export function verifyAccessToken(token) {
  if (!token) throw httpError(401, 'Bearer token required');
  let claims;
  try {
    claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw httpError(401, 'Invalid or expired token');
  }
  if (claims.type !== 'access' || !claims.sub || !claims.exp || !['ADMIN', 'USER'].includes(claims.role)) {
    throw httpError(401, 'Invalid access token');
  }
  return { username: claims.sub, role: claims.role, jti: claims.jti, exp: claims.exp };
}

export async function requireUser(request, roles = []) {
  const token = extractAccessToken(request.headers);
  const user = verifyAccessToken(token);
  if (roles.length && !roles.includes(user.role)) throw httpError(403, 'Insufficient role');
  return { user, token };
}
