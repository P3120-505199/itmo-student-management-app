const JAVA_API_URL = (process.env.JAVA_API_URL || 'http://backend:8080/web-lab-3/api').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(status, message, details = null) { super(message); this.status = status; this.details = details; }
}

/** Shared javaRequest({method,path,token,body}) contract; preserves the custom QUERY method. */
export async function javaRequest({ method = 'GET', path, token, body, headers = {}, signal }) {
  let response;
  try {
    response = await fetch(`${JAVA_API_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        Cookie: `access_token=${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal || AbortSignal.timeout(15000)
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      const timeout = new ApiError(504, 'Java API request timed out'); timeout.code = 'ETIMEDOUT'; throw timeout;
    }
    throw new ApiError(503, 'Java backend is unavailable');
  }
  const text = response.status === 204 ? '' : await response.text();
  if (!response.ok) throw new ApiError(response.status, `Java API returned ${response.status}`, text || null);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}
