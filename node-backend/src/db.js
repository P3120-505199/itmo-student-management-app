import pg from 'pg';
import { config } from './config.js';
const { Pool } = pg;
export const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS outbox_events (
      id UUID PRIMARY KEY, aggregate_type VARCHAR(80) NOT NULL,
      aggregate_id VARCHAR(100) NOT NULL, event_type VARCHAR(100) NOT NULL,
      payload JSONB NOT NULL, actor VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), processed_at TIMESTAMPTZ,
      attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events(created_at)
      WHERE processed_at IS NULL;
    ALTER TABLE students ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS audit_log (
      id BIGSERIAL PRIMARY KEY, event_id UUID NOT NULL UNIQUE,
      student_id BIGINT, actor VARCHAR(128) NOT NULL DEFAULT 'unknown',
      action VARCHAR(80) NOT NULL, old_data JSONB, new_data JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_student ON audit_log(student_id);
    CREATE TABLE IF NOT EXISTS event_deliveries (
      event_id UUID NOT NULL, consumer VARCHAR(80) NOT NULL,
      delivered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY(event_id, consumer)
    );
  `);
}
