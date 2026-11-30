import { config } from './config.js';
export async function javaRequest(path, token, options = {}) {
  const response = await fetch(`${config.javaApiUrl}${path}`, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}`, Cookie: `access_token=${token}`,
      ...(options.body ? {'Content-Type':'application/json'} : {}) }
  });
  const body = response.status === 204 ? null : await response.text();
  if (!response.ok) {
    const error = new Error(`Java API returned ${response.status}: ${body}`);
    error.status = response.status; error.body = body; throw error;
  }
  if (!body) return null;
  try { return JSON.parse(body); } catch { return body; }
}
export async function getAllStudents(token) {
  const result = [];
  for (let page = 0; page < 1000; page++) {
    // The Java service's custom QUERY method is preserved.
    const rows = await javaRequest('/students', token, {
      method: 'QUERY', body: JSON.stringify({page, size:100, sortBy:'id', sortDirection:'asc'})
    });
    if (!Array.isArray(rows)) throw new Error('Unexpected Java students response');
    result.push(...rows);
    if (rows.length < 100) break;
  }
  return result;
}
