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
  PRIMARY KEY(event_id,consumer)
);
