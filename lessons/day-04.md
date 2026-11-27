# День 4. Редирект, срок действия, деактивация

Статус: закрыт (коммит `5d73d32`, проверено живыми curl-тестами 2026-11-27)

Время: 2–2.5 часа.

Цель: три оставшихся endpoint'а ядра. `GET /:code` перенаправляет на целевой
URL (302), `GET /api/links/:id` показывает информацию, `PATCH /api/links/:id`
деактивирует. Истёкшие и неактивные ссылки перестают перенаправлять.

## Теория

**301 против 302 — выбираем 302.** `301 Moved Permanently` браузер и прокси
**запоминают**: второй заход по короткой ссылке может пойти на цель мимо нашего
сервера. Тогда деактивация не сработает — браузер уже «знает» новый адрес.
`302 Found` — временный: браузер спрашивает нас каждый раз, а значит,
видит и деактивацию, и истечение срока. Сокращатель = 302, без исключений.

**Порядок маршрутов — наш единственный конфликт.** `/:code` жадный: под него
подпадает любой односегментный путь, включая служебные. Правило Express:
маршруты проверяются в порядке регистрации, первый совпавший — победил.
Поэтому регистрируем в таком порядке:

1. `/health/*` — уже есть
2. `/api/links` — роутер API (POST, GET /:id, PATCH /:id)
3. `/:code` — редирект, СТРОГО последним

Проверено на Express 5.3.0: `/api/links`, зарегистрированный раньше `/:code`,
выигрывает. Если порядок перепутать — служебные пути «съедятся» редиректом.

**404 против 410.** Кода нет в базе — `404 Not Found` (клиент может ошибиться
в адресе). Код есть, но ссылка истекла или деактивирована — `410 Gone`
(ресурс был, но убран осознанно). Различие помогает клиентам различать
«опечатка» и «ссылка умерла».

## Задание

### 1. Сервис: три новые функции — `server/src/services/links.ts`

Допиши в существующий файл (не переписывай `createLink`):

```ts
export async function getLinkByCode(code: string) {
  return prisma.link.findUnique({ where: { code } });
}

export async function getLinkById(id: string) {
  return prisma.link.findUnique({ where: { id } });
}

export async function deactivateLink(id: string) {
  // updateMany + where isActive: true → возвращает count,
  // который скажет, была ли ссылка уже неактивна
  const result = await prisma.link.updateMany({
    where: { id, isActive: true },
    data: { isActive: false },
  });
  return result.count > 0;
}
```

### 2. Роутер API: GET и PATCH — `server/src/routes/links.ts`

Допиши в существующий файл (импорты обнови сам):

```ts
linksRouter.get('/:id', async (req, res) => {
  const link = await getLinkById(req.params.id);
  if (!link) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  res.json(link);
});

linksRouter.patch('/:id', async (req, res) => {
  const wasActive = await deactivateLink(req.params.id);
  if (!wasActive) {
    // либо нет такой ссылки, либо уже неактивна — для PATCH это одно и то же
    res.status(404).json({ error: 'not_found_or_inactive' });
    return;
  }
  res.json({ id: req.params.id, isActive: false });
});
```

### 3. Роутер редиректа — `server/src/routes/redirect.ts`

Новый файл:

```bash
cat > src/routes/redirect.ts <<'EOF'
import { Router } from 'express';
import { getLinkByCode } from '../services/links.js';

export const redirectRouter = Router();

redirectRouter.get('/:code', async (req, res) => {
  const link = await getLinkByCode(req.params.code);

  if (!link) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  if (!link.isActive || (link.expiresAt && link.expiresAt < new Date())) {
    res.status(410).json({ error: 'gone' });
    return;
  }

  // 302, не 301: браузер не должен запоминать цель
  res.redirect(302, link.targetUrl);
});
EOF
```

### 4. Подключение в `server/src/index.ts`

Две строки. Импорт вверху:

```ts
import { redirectRouter } from './routes/redirect.js';
```

И регистрация ПОСЛЕ всего остального, перед `app.listen`:

```ts
app.use(redirectRouter);
```

### 5. Проверка вручную

```bash
npm run typecheck
npm run dev
```

```bash
# создать тестовую ссылку (запомни свой code)
CODE=$(curl -s -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://example.com/target"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
echo "code = $CODE"

# редирект: curl НЕ следует за 302 сам, смотрим заголовки
curl -i localhost:3000/$CODE        # ожидаю 302 + Location: https://example.com/target

# несуществующий код
curl -i localhost:3000/noSuchCode   # ожидаю 404

# информация о ссылке (возьми id из ответа POST)
curl -i localhost:3000/api/links/ТВОЙ_ID

# деактивация
curl -i -X PATCH localhost:3000/api/links/ТВОЙ_ID   # ожидаю {"isActive":false}

# редирект после деактивации
curl -i localhost:3000/$CODE        # ожидаю 410

# повторная деактивация
curl -i -X PATCH localhost:3000/api/links/ТВОЙ_ID   # ожидаю 404
```

Также проверь истечение срока: создай ссылку с `expiresAt` в прошлом
(например `"2020-01-01T00:00:00Z"`) — редирект должен вернуть 410.

### 6. Коммит и push

```bash
cd ~/Documents/shortlink
git add .
git status   # нет .env, нет generated/
git commit -m "feat: redirect by code, link info, deactivation"
git push
```

## Критерии готовности

- [ ] Существующий код → 302 с `Location: <цель>`
- [ ] Несуществующий код → 404
- [ ] Деактивированная ссылка → 410 на редиректе
- [ ] Истёкшая ссылка → 410 на редиректе
- [ ] PATCH дважды → второй раз 404
- [ ] `GET /api/links/:id` возвращает JSON ссылки, `GET /health/ready` работает
- [ ] `npm run typecheck` чистый, коммит запушен

## Способ проверки (прислать в чат)

Вывод: `curl -i` редиректа (302), `curl -i` редиректа после деактивации (410),
`curl -i` PATCH вторым разом (404), `git log --oneline -1`.

## Вопросы для самопроверки

1. Почему 302, а не 301? Что сломалось бы при 301 после деактивации ссылки?
2. Почему `/:code` регистрируем последним? Что ответит сервер на
   `GET /health` в нашем приложении и почему?
3. Чем 404 отличается от 410 с точки зрения клиента?
4. Зачем в `deactivateLink` `updateMany` с `count`, а не просто `update`?
   (подсказка: update по несуществующему id бросит исключение)
5. Кто выполняет реальный переход на целевой сайт — наш сервер или браузер?
   Куда девается наш сервер в цепочке после ответа 302?
