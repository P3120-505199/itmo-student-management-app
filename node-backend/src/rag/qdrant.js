// Minimal Qdrant REST client (no SDK dependency). `fetchImpl` is injectable for tests.

export class QdrantError extends Error {
  constructor(message, status) { super(message); this.status = status; this.retryable = !status || status >= 500; }
}

const PAYLOAD_INDEXES = {
  modality: 'keyword', messageKey: 'keyword', messageId: 'integer', chatId: 'keyword',
  albumId: 'integer', authorId: 'keyword', dateUnix: 'integer'
};

export class QdrantClient {
  constructor({ url, collection, apiKey, fetchImpl = fetch, timeoutMs = 30000 }) {
    this.base = url.replace(/\/$/, '');
    this.collection = collection;
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, body) {
    let response;
    try {
      response = await this.fetch(`${this.base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { 'api-key': this.apiKey } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) {
      throw new QdrantError(`Qdrant is unreachable: ${error.message}`);
    }
    const text = await response.text();
    if (!response.ok) throw new QdrantError(`Qdrant ${method} ${path} -> ${response.status}: ${text.slice(0, 300)}`, response.status);
    return text ? JSON.parse(text).result : null;
  }

  /** Creates the collection on first use; refuses to continue if the vector size does not match. */
  async ensureCollection(size) {
    let info = null;
    try {
      info = await this.request('GET', `/collections/${this.collection}`);
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    if (info) {
      const existing = info.config?.params?.vectors?.size;
      if (existing !== size) {
        const err = new QdrantError(`Collection ${this.collection} has vector size ${existing}, the model produces ${size}. ` +
          'Use another collection or re-create it: vectors of different models/dimensions must not be mixed.', 409);
        err.retryable = false;
        throw err;
      }
    } else {
      await this.request('PUT', `/collections/${this.collection}`, { vectors: { size, distance: 'Cosine' } });
    }
    for (const [field, schema] of Object.entries(PAYLOAD_INDEXES)) {
      await this.request('PUT', `/collections/${this.collection}/index?wait=true`, { field_name: field, field_schema: schema });
    }
  }

  /** Returns Map(pointId -> payload) for the ids that exist. */
  async getPayloads(ids) {
    if (!ids.length) return new Map();
    const points = await this.request('POST', `/collections/${this.collection}/points`,
      { ids, with_payload: true, with_vector: false });
    return new Map(points.map(point => [point.id, point.payload]));
  }

  /** Idempotent: a point with the same id is overwritten, never duplicated. */
  async upsert(points) {
    if (!points.length) return;
    await this.request('PUT', `/collections/${this.collection}/points?wait=true`, { points });
  }

  async count(filter) {
    const result = await this.request('POST', `/collections/${this.collection}/points/count`, { exact: true, ...(filter ? { filter } : {}) });
    return result.count;
  }

  /** All points of one source message (text chunks and photos), e.g. to restore the original ad. */
  async scrollByMessage(messageKey) {
    const result = await this.request('POST', `/collections/${this.collection}/points/scroll`, {
      filter: { must: [{ key: 'messageKey', match: { value: messageKey } }] },
      limit: 256, with_payload: true, with_vector: false
    });
    return result.points;
  }

  async search({ vector, limit = 5, modality }) {
    return this.request('POST', `/collections/${this.collection}/points/search`, {
      vector, limit, with_payload: true,
      ...(modality ? { filter: { must: [{ key: 'modality', match: { value: modality } }] } } : {})
    });
  }
}
