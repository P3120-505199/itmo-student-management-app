// HTTP client of the Python embedding service.

export class EmbeddingServiceError extends Error {
  constructor(message, { status, retryable }) { super(message); this.status = status; this.retryable = retryable; }
}

export class EmbeddingsClient {
  constructor({ url, fetchImpl = fetch, timeoutMs = 300000 }) {
    this.base = url.replace(/\/$/, '');
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, body, timeoutMs = this.timeoutMs) {
    let response;
    try {
      response = await this.fetch(`${this.base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      throw new EmbeddingServiceError(`Embedding service is unreachable: ${error.message}`, { retryable: true });
    }
    const text = await response.text();
    if (!response.ok) {
      // 503 = model still loading: worth retrying; 4xx = our request is wrong: not worth it
      throw new EmbeddingServiceError(`Embedding service ${path} -> ${response.status}: ${text.slice(0, 300)}`,
        { status: response.status, retryable: response.status >= 500 });
    }
    return JSON.parse(text);
  }

  /** {ready, model, dim, device, dtype}. Throws if the model is not ready. */
  health() { return this.request('GET', '/health', undefined, 10000); }

  async embedTexts(texts, { role = 'passage', recipe = 'native' } = {}) {
    const result = await this.request('POST', '/embed/text', { texts, role, recipe });
    return result.embeddings;
  }

  /** items: [{id, type: 'text'|'image', text | image_b64}] -> [{id, ok, embedding | errorCode, error}] */
  async embedBatch(items) {
    return (await this.request('POST', '/embed/batch', { items })).results;
  }
}
