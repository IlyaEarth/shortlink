# День 5. Единый формат ошибок и шлифовка HTTP-слоя

Статус: закрыт (коммиты `a863cd1` + фикс `e22b330`, проверено 2026-11-28;
на ревью пойман и исправлен пропущенный перевод redirect.ts на ApiError)

Время: 2 часа.

Цель: все ошибки API выглядят одинаково; неизвестные маршруты дают 404;
сервер не палит технологии; вспомогательная мелочь, которая отличает
«собранное приложение» от набора endpoint'ов.

## Теория

**Зачем единый формат.** Сейчас наши ошибки — набор случайных тел:
`{"error":"not_found"}`, `{"error":"gone"}`, у zod свой массив `details`.
Клиенту придётся писать парсер под каждый случай. Договоримся об одной форме:

```json
{ "error": { "code": "string_machine-readable", "message": "human-readable" } }
```

Правило: `code` — для кода клиента (switch по нему), `message` — для человека
(логи, отладка). Ни больше, ни меньше.

**Ожидаемые ошибки против дефектов** (подробно в `theory/day-03.md`):
ожидаемые (не найдено, 410, валидация) — формируем сами в обработчиках;
дефекты (исключения из сервиса, баги) — ловит центральный error middleware
Express: `(err, req, res, next)` с ЧЕТЫРЬМЯ аргументами. Express узнаёт его
по числу параметров. Туда — обобщённый 500, без деталей наружу.

**404 для «мимо».** Запрос на несуществующий путь (`GET /foobar/baz`)
сейчас получает HTML-заглушку Express. Правильно — наш формат ошибки.
Ловушка: `app.use(404handler)` без пути надо ставить ПОСЛЕ всех маршрутов,
но ДО error middleware.

**Мелочи, которые считаются.** `X-Powered-By: Express` — убираем
(`app.disable('x-powered-by')`): чужие не должны знать наш стек.
На ответы редиректа добавим `Cache-Control: no-store`, чтобы ни один
браузер/прокси не закэшировал 302 (иначе деактивация «не сработает» у
части пользователей — помнишь 301-проблему? кэширование 302 у некоторых
прокси случается тоже).

## Задание

### 1. Единый формат — `server/src/lib/errors.ts`

```bash
cat > src/lib/errors.ts <<'EOF'
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}
EOF
```

### 2. Центральный обработчик ошибок — `server/src/middleware/error-handler.ts`

```bash
mkdir -p src/middleware
cat > src/middleware/error-handler.ts <<'EOF'
import type { ErrorRequestHandler } from 'express';
import { errorBody } from '../lib/errors.js';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // ожидаемая ошибка — код и статус из неё
  if (err instanceof ApiError) {
    res.status(err.statusCode).json(errorBody(err.code, err.message));
    return;
  }
  // всё остальное — дефект: наружу обобщённо, детали в консоль
  console.error(err);
  res.status(500).json(errorBody('internal', 'internal server error'));
};
EOF
```

Добавь импорт `ApiError` из `../lib/errors.js`.

### 3. Переводим обработчики на новый формат

В `src/routes/links.ts` и `src/routes/redirect.ts` замени все ручные
`res.status(...).json({ error: '...' })` на бросок `ApiError`:

```ts
// было
res.status(404).json({ error: 'not_found' });
// стало
throw new ApiError(404, 'not_found', 'link not found');
```

В POST-обработчике валидацию оставь как есть по смыслу, но приведи к формату:

```ts
if (!parsed.success) {
  throw new ApiError(400, 'validation_failed', parsed.error.issues
    .map((i) => `${i.path.join('.')}: ${i.message}`)
    .join('; '));
}
```

`async`-обработчики могут бросать — Express 5 сам доставит ошибку
в error middleware (проверено теорией дня 3).

### 4. 404-ловушка — в `src/index.ts`

После ВСЕХ маршрутов, ПЕРЕД `errorHandler`:

```ts
app.use((_req, res) => {
  res.status(404).json(errorBody('not_found', 'route not found'));
});
```

И в самом конце — error middleware (он же единственный с 4 аргументами):

```ts
app.use(errorHandler);
```

Не забудь импорты. И сразу после создания app:

```ts
app.disable('x-powered-by');
```

### 5. no-store на редирект — `src/routes/redirect.ts`

Перед `res.redirect`:

```ts
res.set('Cache-Control', 'no-store');
```

### 6. Проверка

```bash
npm run typecheck && npm run dev
```

```bash
# все ошибки — одинаковой формы
curl -s localhost:3000/noSuchCode
curl -s localhost:3000/definitely/not/a/route
curl -s -X POST localhost:3000/api/links -H 'Content-Type: application/json' -d '{}'
curl -s -X PATCH localhost:3000/api/links/nonexistent-id

# редирект жив и без кэша
CODE=$(curl -s -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://example.com/x"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
curl -i localhost:3000/$CODE        # 302, Location, Cache-Control: no-store, нет X-Powered-By
curl -i localhost:3000/health/live  # тоже без X-Powered-By
```

### 7. Коммит и push

```bash
cd ~/Documents/shortlink
git add .
git commit -m "feat: unified error format, 404 handler, hide x-powered-by"
git push
```

## Критерии готовности

- [ ] Любая ошибка API — тело вида `{"error":{"code":...,"message":...}}`
- [ ] Мусорный путь (`/foo/bar`) → 404 в нашем формате
- [ ] Нет `X-Powered-By` ни в одном ответе
- [ ] Редирект содержит `Cache-Control: no-store`
- [ ] Успешные ответы (201, 200, 302) работают как раньше
- [ ] `npm run typecheck` чистый, коммит запушен

## Способ проверки (прислать в чат)

Вывод: `curl -s` на мусорный путь, на `noSuchCode`, на POST с `{}`;
`curl -i` редиректа (заголовки).

## Вопросы для самопроверки

1. Почему error middleware ставим ПОСЛЕ 404-ловушки? Что будет, если
   наоборот?
2. Почему дефект даёт обобщённый 500, а ожидаемая ошибка — конкретный код?
   Кому и куда уходят детали дефекта?
3. Зачем класс `ApiError`, а не просто `throw new Error('not found')`?
   Что middleware не смог бы понять?
4. Почему `Cache-Control: no-store` на редиректе — это защита деактивации?
5. По какому признаку Express отличает error middleware от обычного?
