# ЛР7 — что нужно сделать после получения исправленной версии

Этот список относится к твоей части: Telegram-данные, FastAPI/Omni-Embed, Qdrant, Redis/BullMQ и прогресс индексации. Страница вопросов к RAG, семантический поиск и генерация ответа через LLM остаются отдельными задачами общей интеграции ЛР7.

## 1. Подготовить Telegram-выгрузку

1. Открой Telegram Desktop и чат «ВЯЗЬМА БАРАХОЛКА».
2. Выбери `⋮` → `Export chat history`.
3. Выбери формат `Machine-readable JSON` и включи `Photos`.
4. Скопируй `result.json` и каталог `photos/` в:

   ```text
   data/telegram/export/result.json
   data/telegram/export/photos/...
   ```

5. Не переименовывай файлы фотографий и не коммить каталог `data/telegram`: там пользовательские данные.
6. Проверь, что `result.json` содержит массив `messages`, а фотографии действительно лежат в `photos/`.

Сообщения с фото-ссылками теперь не удаляются при очистке, даже если файл не попал в экспорт. Недоступные и повреждённые фотографии будут отражены в отчёте как ошибки, а не молча потеряны.

## 2. Подготовить Hugging Face

1. Открой страницу модели `MBZUAI/Omni-Embed-Mini-0.9B` на Hugging Face.
2. Если репозиторий запрашивает доступ, прими условия использования.
3. Создай Hugging Face access token с правом чтения модели.
4. В корневом `.env` укажи:

   ```dotenv
   RAG_ENABLED=true
   EMBED_BACKEND=omni
   EMBED_DEVICE=auto
   EMBED_DTYPE=auto
   EMBED_DIM=1024
   HF_TOKEN=твой_токен
   ```

   Не отправляй токен в Git, отчёт или преподавателю. Не вставляй его в исходный код.

`auto` выбирает доступное устройство. На CPU используется FP32; на CUDA — BF16 при поддержке GPU, иначе FP16. Если у тебя нет совместимой NVIDIA GPU, используй CPU-конфигурацию.

## 3. Запустить инфраструктуру

Из корня проекта:

```powershell
docker compose --profile rag up --build
```

Первый запуск может быть долгим: образ устанавливает PyTorch, а сервис скачивает веса модели. Дождись, пока сервис эмбеддингов станет healthy. Не запускай индексацию, пока модель не готова.

Для проверки без скачивания модели можно временно установить `EMBED_BACKEND=fake`, но это только тест конвейера — качество эмбеддингов и поиск по фотографиям такой запуск не проверяет. Перед реальной проверкой верни `EMBED_BACKEND=omni`.

Для NVIDIA GPU при установленном NVIDIA Container Toolkit используй:

```powershell
$env:TORCH_INDEX_URL="https://download.pytorch.org/whl/cu124"
$env:EMBED_DEVICE="cuda"
docker compose -f compose.yaml -f compose.gpu.yaml --profile rag up --build
```

## 4. Проверить сервисы

Открой приложение и войди под ADMIN. В DevTools → Console выполни:

```javascript
await fetch('/api/rag/health').then(r => r.json())
```

Проверь, что у `redis`, `qdrant` и `embeddingService` значение `ok: true`, а у embedding service `ready: true`. Если модель ещё загружается, подожди и повтори запрос.

Дополнительно Qdrant Dashboard доступен локально: `http://localhost:6333/dashboard`.

## 5. Запустить индексацию

В той же консоли браузера, где выполнен вход ADMIN:

```javascript
const response = await fetch('/api/rag/index', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({})
});
const job = await response.json();
console.log(job);
```

Сохрани `jobId`. Ответ должен содержать `status: "queued"`.

Проверить состояние:

```javascript
await fetch(`/api/rag/index/${job.jobId}`).then(r => r.json())
```

В ответе смотри `status`, `stage`, `total`, `processed`, `errors`, `errorMessage` и `report`. Повторная индексация тех же данных не должна создавать дубликаты. Не запускай `force: true` без необходимости: он пересчитывает все эмбеддинги.

## 6. Проверить прогресс WebSocket/WebRTC

Подключённый ADMIN-браузер получает события `rag-progress` через существующий WebSocket signaling, а затем пересылает их по имеющимся WebRTC DataChannels.

Чтобы временно увидеть события в консоли браузера:

```javascript
window.addEventListener('rag:progress', event => console.log(event.detail));
```

События содержат `jobId`, `status`, `stage`, `total`, `processed`, `errors`, `errorMessage` и время `at`. Убедись, что события относятся к запущенному `jobId`, этапы меняются, а `processed` доходит до `total`. Отдельная UI-страница с индикатором прогресса в эту исправленную часть не добавлена — это задача фронтенд-интеграции.

## 7. Собрать реальные цифры для отчёта

Перед полной индексацией можно получить предварительную статистику без Redis, Qdrant и модели:

```powershell
cd node-backend
npm install
npm run rag:inspect -- ../data/telegram/export
npm test
```

После индексации возьми окончательные цифры из `report` у `GET /api/rag/index/:jobId`:

- `period` — период выгрузки;
- `sourceMessages` — исходные сообщения;
- `messagesAfterCleaning` и `droppedByReason` — результат очистки;
- `photos`, `photosNotIncludedInExport`, `photosMissingFiles` — фото и проблемы с ними;
- `textChunks`, `imageChunks`, `chunks` — фрагменты;
- `embeddingsComputed`, `skippedAlreadyIndexed` — вычисленные и пропущенные векторы;
- `durationMs` — время индексации;
- `model`, `dim`, `device` — модель и фактическое устройство.

Не подставляй примерные числа в отчёт: используй результаты собственной выгрузки и реального запуска.

## 8. Что проверить вручную перед сдачей

- [ ] Есть сообщение только с фотографией — оно остаётся после очистки и индексируется, если файл доступен.
- [ ] Есть фото-ссылка без доступного файла — сообщение не удаляется, ошибка видна в отчёте.
- [ ] Повреждённое изображение не останавливает обработку остальных фрагментов.
- [ ] Повторная индексация не увеличивает число точек в Qdrant.
- [ ] После временного отключения embedding service задача может быть повторена, а уже сохранённые точки пропускаются.
- [ ] В Qdrant у каждой точки есть `messageKey`, `messageId`, автор, дата и `originalText`.
- [ ] Прогресс приходит в браузер как событие `rag:progress`.
- [ ] Для нескольких ADMIN-браузеров прогресс ретранслируется по WebRTC DataChannel.
- [ ] Проверена реальная модель Omni-Embed, а не только FakeBackend.

## 9. Ограничения, которые важно не скрывать в отчёте

- Автотесты Python проверяют API и FakeBackend; они не доказывают качество настоящей Omni-Embed на русском языке.
- Node.js интеграционные тесты с настоящими Redis, BullMQ и Qdrant нужно выполнить отдельно в Docker.
- Для оценки межмодального поиска нужен небольшой ручной набор: русский запрос, соответствующая фотография и несколько похожих/неподходящих фотографий.
- В этой части реализована индексация и доставка прогресса. RAG-поиск, LLM-ответ и страница вопросов/источников должны быть добавлены в общей интеграции лабораторной.
