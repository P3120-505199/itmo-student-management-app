# ЛР6: CSV и журнал событий

## Сервис

CSV и HTTP API журнала обслуживает единый Node.js backend `node-backend` (`node:http`; он же выполняет WebRTC-сигналинг и Outbox worker). Отдельного сервиса журнала и второй реализации CSV больше нет: в системе два backend-сервиса — Java и Node.js. Публичный префикс `/api/realtime/` сохранён для совместимости с frontend.

Основные файлы:

- `node-backend/src/csv/routes.js` — HTTP endpoints и проверка методов/Content-Type.
- `node-backend/src/csv/import.js` — потоковый импорт, последовательные POST в Java, отчёт и остановка при критических ошибках.
- `node-backend/src/csv/export.js` — постраничный `QUERY /students`, временный файл, сравнение revision до/после.
- `node-backend/src/csv/parser.js` — потоковый CSV parser: UTF-8 BOM, LF/CRLF, кавычки, escaped quotes, запятые и переносы строк внутри полей.
- `node-backend/src/csv/serializer.js` — CSV serializer с корректным quoting.
- `node-backend/src/csv/validation.js` — проверка заголовков и полей.
- `node-backend/src/audit/repository.js` — SQL-чтение представления `audit_log` с пагинацией и фильтрами.

## HTTP API

| Метод | Endpoint | Доступ |
|---|---|---|
| POST | `/api/realtime/csv/import` | ADMIN |
| GET | `/api/realtime/csv/export` | USER, ADMIN |
| GET | `/api/realtime/audit?page=0&size=20` | ADMIN |
| GET | `/api/audit?limit=50&offset=0` | ADMIN, legacy alias |

Журнал читается из SQL view `audit_log`, построенного на `students_history`. Файловый JSONL-журнал больше не используется.

## Разделение доступа к PostgreSQL

`node-backend` подключается к PostgreSQL под `STUDENT_EVENTS_DB_USER`. Роль получает `USAGE` на схему и `SELECT` только на `audit_log`. Она не имеет прав на изменение `students`, `students_history` или `outbox_events`.

CSV импорт/экспорт по-прежнему обращается к Java API. Outbox worker в том же сервисе получает события и подтверждает (удаляет) их через внутренний Java API по `INTERNAL_SERVICE_TOKEN`; прямого SQL-доступа к Outbox у него нет.

## Запуск

Для Docker Compose задайте переменные из `.env.example`, включая отдельный пароль `STUDENT_EVENTS_DB_PASSWORD`. На новой БД роль и grants создаются init-скриптом PostgreSQL.

Для локального запуска сервиса задать `NODE_PORT`, `INTERNAL_SERVICE_TOKEN`, `STUDENT_EVENTS_DB_HOST`, `STUDENT_EVENTS_DB_PORT`, `STUDENT_EVENTS_DB_NAME`, `STUDENT_EVENTS_DB_USER`, `STUDENT_EVENTS_DB_PASSWORD`, `JWT_SECRET`, `JAVA_API_URL`, затем:

```bash
cd node-backend
npm install
npm start
```

Тесты:

```bash
cd node-backend
npm test
```


### Concurrency and SCD Type 4 integrity

`PUT /students/{id}` and `PATCH /students/{id}` require the `If-Match` header containing the version returned by the last student read. Missing `If-Match` returns HTTP 428; a stale version returns HTTP 409. Both operations lock the student row before reading and updating it. Student changes, the append-only history snapshot, the Outbox row, and the dataset revision are committed in one transaction. `students_history` stores immutable snapshots; the latest snapshot is the row with the greatest `version`. PostgreSQL deferred constraint triggers reject a commit if the current `students` row and its latest history snapshot differ.


### Обязательная миграция SCD4 (V5)

Для существующей базы после V4 необходимо один раз применить `backend/db/migrations/V5__append_only_scd4_and_integrity.sql` от имени владельца схемы. Миграция сохраняет прежний `valid_from` как `created_at`, удаляет `valid_to`, устанавливает запрет UPDATE/DELETE исторических снимков, отложенные проверки соответствия `students` последней версии истории и наличия Outbox-события, а также таблицу `dataset_revision`. Для новой пустой базы актуальная схема создаётся через `backend/db/init.sql`; V5 поверх неё повторно запускать не нужно.
