import pg from 'pg';

const { Pool } = pg;
const required = ['STUDENT_EVENTS_DB_HOST', 'STUDENT_EVENTS_DB_NAME', 'STUDENT_EVENTS_DB_USER', 'STUDENT_EVENTS_DB_PASSWORD'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing environment variable ${key}`);
}

export const pool = new Pool({
  host: process.env.STUDENT_EVENTS_DB_HOST,
  port: Number(process.env.STUDENT_EVENTS_DB_PORT || 5432),
  database: process.env.STUDENT_EVENTS_DB_NAME,
  user: process.env.STUDENT_EVENTS_DB_USER,
  password: process.env.STUDENT_EVENTS_DB_PASSWORD,
  max: 5,
  connectionTimeoutMillis: 5000,
  application_name: 'student-events-service'
});
