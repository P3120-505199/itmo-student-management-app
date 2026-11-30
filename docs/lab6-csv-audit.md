# ЛР6 — CSV import/export и журнал аудита

## Реализовано

### CSV

- `realtime/src/csv/routes.js` — HTTP endpoints и проверка методов/Content-Type.
- `realtime/src/csv/import.js` — потоковый импорт, последовательные POST в Java, отчёт и остановка при критических ошибках.
- `realtime/src/csv/export.js` — постраничный `QUERY /students`, временный файл, сравнение ревизий до/после и отправка файла только после успешной проверки.
- `realtime/src/csv/parser.js` — потоковый CSV parser: UTF-8 BOM, LF/CRLF, кавычки, экранированные кавычки, запятые и переносы строк внутри полей.
- `realtime/src/csv/serializer.js` — CSV serializer с корректным quoting.
- `realtime/src/csv/validation.js` — проверка заголовков и всех полей по контракту задания.
- `realtime/src/csv/constants.js` — заголовки и лимиты.

Endpoints:

| Метод | Путь | Роли |
|---|---|---|
| POST | `/api/realtime/csv/import` | ADMIN |
| GET | `/api/realtime/csv/export` | USER, ADMIN |

Импорт принимает `text/csv; charset=utf-8`, до 10 MiB. Он не обновляет существующие записи. Дубликаты в текущем файле и ответы Java `409` попадают в `skipped`. Ошибки валидации отдельных строк не останавливают импорт. `401/403`, недоступность Java, timeout, превышение размера и синтаксическая ошибка CSV останавливают обработку. Для timeout результат строки помечается `unknown`; автоматический повтор POST не выполняется.

Отчёт содержит `status`, `processed`, `created`, `skipped`, `failed`, `unknown`, `errors`; подробные ошибки ограничены первыми 100. Для завершённого импорта выполняется инвариант `processed = created + skipped + failed + unknown`.

Экспорт читает студентов страницами по 100 через специальный HTTP-метод `QUERY`. Перед и после выгрузки запрашивается `GET /students/revision`. Если ревизия изменилась, возвращается `409`, временный файл удаляется, а CSV не отправляется клиенту.

### Ревизия Java API

Добавлен `GET /students/revision` в `StudentResource`. Он возвращает число строк в `outbox_events`. Каждое успешное изменение студента в `StudentService` уже записывает ровно одно outbox-событие в той же JTA-транзакции; поэтому счётчик монотонно меняется вместе с изменениями данных. Это не требует отдельной таблицы или новой миграции.

### Журнал аудита

- `realtime/src/audit/repository.js` — JSONL repository, последовательная очередь записи, `fsync`, восстановление индексов при старте и дедупликация по `eventId`.
- `realtime/src/audit/service.js` — валидация и `appendAuditEvent(event)`.
- `realtime/src/audit/routes.js` — фильтрация и пагинация API.

Endpoint: `GET /api/realtime/audit?page=0&size=20&type=STUDENT_CREATED&actor=admin`, только ADMIN. Размер страницы — 1..100, сортировка — от новых к старым.

Файл задаётся `AUDIT_FILE`, в Compose это `/app/data/audit.jsonl`. Volume `audit_data` подключён к Node outbox consumer и к CSV/Audit HTTP-сервису. Запись выполняется до подтверждения обработки outbox-события. Повторный `eventId` не создаёт дубликат. Старый Lab 5 audit_log продолжает заполняться для обратной совместимости; API ЛР6 читает JSONL. HTTP-сервис перечитывает JSONL перед выдачей списка, поэтому видит события, дописанные outbox consumer в другом контейнере.

### HTTP и интеграция

- `realtime/src/server.js` — чистый Node.js HTTP server, без Express и без подключения к PostgreSQL.
- `realtime/src/auth.js` — адаптер к существующему JWT middleware проекта; повторная реализация выдачи/подписания токенов не выполняется.
- `realtime/src/api.js` — `javaRequest({ method, path, token, body })`, включая `QUERY`, тайм-аут Java-запросов и нормализацию ошибок.
- `realtime/src/http.js` — единый JSON error response.
- `realtime/Dockerfile` — отдельный контейнер CSV/Audit.
- `frontend/nginx.conf` проксирует `/api/realtime/` в этот сервис; `frontend/vite.config.js` содержит proxy для локальной разработки.
- Существующий outbox consumer вызывает `appendAuditEvent()` и сохраняет запись JSONL до отметки события обработанным.

## Frontend

В исходном ZIP frontend — **Svelte 5 + Vite + `svelte-spa-router`**, а не SvelteKit. Поэтому вместо несуществующих в этом репозитории `+page.server.js`/`hooks.server.js` добавлены совместимые SPA-страницы:

- `/students/csv` — экспорт для USER/ADMIN, импорт и отчёт только для ADMIN.
- `/audit` — журнал, фильтры, пагинация, ADMIN-only guard.
- `frontend/src/services/realtimeHttp.js` — общий `realtimeRequest()`; компоненты не вызывают `fetch()` напрямую.
- Стили вынесены в `csv.css` и `audit.css`.

SSR и SvelteKit server load намеренно не добавлялись: миграция SPA на SvelteKit потребовала бы полной замены маршрутизации и механизма загрузки данных ЛР5, что не является безопасным изменением для этого архива.

## Запуск

1. Создать `.env` из `.env.example`, установить сильный `JWT_SECRET` (тот же секрет у Java и Node).
2. Запустить из корня проекта: `docker compose up --build`.
3. Открыть `http://localhost:3000`.
4. Страница CSV: `/students/csv`; журнал: `/audit`.

Для локального запуска CSV/Audit сервиса отдельно задать `JWT_SECRET`, `JAVA_API_URL`, `AUDIT_FILE` и выполнить `cd realtime && npm install && npm start`. Для frontend dev server добавить Node-сервис на `localhost:3002`.

## Тесты

Из каталога `realtime`:

```bash
node --test
```

Покрыты 20 тестами CSV parser/validation/import/export, конфликты ревизии, timeout/unknown, лимит размера, ошибки заголовков, JSONL concurrency/deduplication/restart и обновление файла между контейнерами.

## Ограничения проверки в этой среде

Модульные тесты выполняются встроенным `node:test` без внешних зависимостей. Полную сборку Docker и Java Maven здесь выполнить не удалось (Docker/Maven CLI недоступны). Сборка frontend также не подтверждена: `npm ci` не завершился из-за недоступности загрузки одного из пакетов из npm registry. Исходный frontend не является SvelteKit, поэтому соответствующие SvelteKit-only пункты ТЗ не реализованы без миграции.
