// Compatibility adapter over the shared JWT middleware already used by the Java/Node integration.
// The CSV/audit modules do not implement or issue tokens themselves.
import { authenticate } from '../../node-backend/src/auth.js';

export async function requireUser(request, roles = []) {
  let failure = null;
  const response = {
    status(code) { this.statusCode = code; return this; },
    json(payload) { failure = { status: this.statusCode || 401, payload }; return this; }
  };
  authenticate(request, response, () => {});
  if (failure) {
    const error = new Error(failure.payload?.error || 'Authentication required');
    error.status = failure.status;
    throw error;
  }
  if (!request.user) { const error = new Error('Authentication required'); error.status = 401; throw error; }
  if (roles.length && !roles.includes(request.user.role)) {
    const error = new Error('Insufficient role'); error.status = 403; throw error;
  }
  return { user: request.user, token: request.accessToken };
}
