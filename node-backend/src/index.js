import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { csvRouter } from './csv.js';
import { attachRealtime } from './realtime.js';
import { startOutboxWorker } from './outbox-worker.js';

const app = express();
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors({ origin: config.corsOrigin === '*' ? true : config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '6mb' }));
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'node-backend' }));
app.use('/api/students', csvRouter);
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Internal server error' });
});

const server = http.createServer(app);
const realtime = attachRealtime(server);
const stopWorker = startOutboxWorker(realtime);
server.listen(config.port, '0.0.0.0', () => console.log(`Node backend listening on ${config.port}`));

async function shutdown() {
  stopWorker();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
