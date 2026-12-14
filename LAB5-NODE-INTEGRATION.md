> Примечание: этот документ описывает исходную интеграцию ЛР5. В ЛР6 схема Outbox и аудита заменена, а сервисы `node-backend` и журнала объединены в один Node.js backend (`node-backend`); CSV реализован один раз, в `node-backend/src/csv/`. Актуально: [docs/lab6-scd-type4.md](docs/lab6-scd-type4.md), [docs/lab6-csv-audit.md](docs/lab6-csv-audit.md).

# ЛР5: Node.js / WebRTC интеграция

## Что добавлено

- `node-backend/` — отдельный Node.js сервис на Express + ws.
- JWT validation: проверяется тот же HS256 access JWT, который выпускает Java.
  Поддерживаются существующий HttpOnly cookie `access_token` и Bearer header.
- `outbox_events` — Java записывает событие в рамках транзакции изменения студента.
- Node worker читает Outbox через `FOR UPDATE SKIP LOCKED`, пишет `audit_log`,
  сохраняет отметку доставки и публикует событие администраторам.
- `/api/audit` — журнал (ADMIN).
- `/api/students/export` — CSV export (ADMIN).
- `/api/students/import` — CSV import (ADMIN), принимает JSON `{ "csv": "..." }`.
- `/ws/signaling` — WebSocket только для signaling/peer discovery; SDP/ICE
  передаются между ADMIN-клиентами. Уведомления между браузерами пересылаются
  по WebRTC RTCDataChannel.
- Frontend `realtime.js` поднимает mesh-соединения для ADMIN и генерирует
  событие `students:changed`; RxJS live updates подписан на это событие.

## Запуск

1. Скопировать `.env.example` в `.env`.
2. Обязательно заменить `JWT_SECRET` на случайную строку минимум 32 байта.
   Значение должно быть одинаковым для Java и Node.js.
3. Выполнить `docker compose up --build`.
4. Frontend: http://localhost:3000
5. Node health: http://localhost:3000/node-health (для локального теста напрямую
   можно временно опубликовать порт 3001 в compose).

## API Node.js

| Method | Path | Access |
|---|---|---|
| GET | `/api/audit?limit=50&offset=0` | ADMIN |
| GET | `/api/students/export` | ADMIN |
| POST | `/api/students/import` | ADMIN |
| WS | `/ws/signaling` | ADMIN |

Импорт ожидает JSON body с полем `csv`, не multipart upload. Экспорт содержит
`rowVersion` — SHA-256 хеш текущего набора полей студента. Импорт обновления
проверяет хеш относительно актуальной записи из Java API и возвращает конфликт,
если запись успела измениться после экспорта. Это optimistic conflict detection
на уровне CSV; окончательное изменение всё равно выполняет Java.

## Outbox event contract

Java пишет события `STUDENT_CREATED`, `STUDENT_UPDATED`, `STUDENT_DELETED`:

```json
{
  "oldData": null,
  "newData": {
    "id": 123,
    "fullName": "..."
  }
}
```

Для удаления `oldData` содержит удалённого студента, `newData` равен null.
`actor` берётся из SecurityContext Java. Node worker делает audit insert
идемпотентным по `event_id`.

## WebRTC / сеть

WebSocket проксируется Nginx и нужен только для сигналинга. Для браузеров
за NAT/firewall production deployment должен настроить TURN-сервер (например,
coturn) и заполнить `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`. Текущий
frontend-клиент использует STUN URL и для production TURN ICE server нужно
добавить в `frontend/src/services/realtime.js` (см. TODO).

## Важные границы текущего репозитория

Исходный frontend в архиве — Vite + Svelte 5 + `svelte-spa-router`, а не
SvelteKit. Поэтому SSR, SvelteKit middleware, `depends()` / `invalidate()`
в исходном приложении отсутствуют. В этой поставке реализовано событие
инвалидации/обновления для существующего SPA (`students:changed`) и сохранён
текущий RxJS polling/focus refresh. Полноценное SSR/SvelteKit требование
потребует отдельной миграции frontend и не может быть выполнено безопасно
простым добавлением файлов без переписывания маршрутизации и загрузки данных.

## Миграции существующей БД

Node автоматически создаёт необходимые таблицы при старте. SQL миграция
Java находится в `backend/db/migrations/V2__create_outbox_events.sql`.
Если используется уже существующий Docker volume, таблица будет создана
Node startup migration; `backend/db/init.sql` выполняется только при первом
создании PostgreSQL volume.

## Ограничения и production hardening

- В этой версии импорт обрабатывается построчно; для больших CSV нужен job queue.
- Для WebRTC mesh число соединений растёт квадратично с числом администраторов.
  Для большой группы нужен SFU/relay-архитектура.
- Node worker и frontend peer mesh реализованы как учебная интеграция, не
  как production high-availability cluster. Несколько Node replicas потребуют
  общего distributed lease/consumer coordination.
- Java `StudentResponseDto` не содержит version/updatedAt. CSV использует
  content hash snapshot вместо добавления JPA `@Version`, чтобы не ломать
  существующий контракт API.


### Concurrency and SCD Type 4 integrity

`PUT /students/{id}` and `PATCH /students/{id}` require the `If-Match` header containing the version returned by the last student read. Missing `If-Match` returns HTTP 428; a stale version returns HTTP 409. Both operations lock the student row before reading and updating it. Student changes, the append-only history snapshot, the Outbox row, and the dataset revision are committed in one transaction. `students_history` stores immutable snapshots; the latest snapshot is the row with the greatest `version`. PostgreSQL deferred constraint triggers reject a commit if the current `students` row and its latest history snapshot differ.
