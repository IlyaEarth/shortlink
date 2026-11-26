# День 3. POST /api/links: валидация и генерация кода

Статус: закрыт (коммит `e507df8`, проверено живыми curl-тестами 2026-11-26)

Время: 2–2.5 часа.

Цель: endpoint `POST /api/links` принимает `targetUrl` (+ опциональный
`expiresAt`), валидирует их на runtime, генерирует короткий код через
криптостойкий генератор и сохраняет ссылку в БД с повторными попытками
при коллизии кода.

## Теория

**Почему runtime-валидация, а не только типы TS.** TypeScript стирается при
компиляции. Всё, что пришло по HTTP — это `unknown`, пока схема не доказала
обратное. zod валидирует данные в рантайме и выводит тип (`z.infer`), так что
источник правды один.

**Почему не делаем запросы к пользовательскому URL.** Мы НИКОГДА не ходим
по `targetUrl`, чтобы «проверить, что он жив». Это открывает SSRF: атакующий
подсунул бы `http://169.254.169.254/...` (внутренние адреса облака) или
`http://localhost:5432` — и наш сервер сам атаковал бы свою инфраструктуру.
Валидация формата — да, доступность — никогда.

**Генерация кода.** Алфавит 62 символа (a-z, A-Z, 0-9), длина 8 → 62⁸ ≈ 2.2×10¹⁴
комбинаций. При 1 млн созданных ссылок вероятность хотя бы одной коллизии
(парадокс дней рождения) ≈ 1 млн² / (2 × 2.2×10¹⁴) ≈ 0.0002%. Генератор —
`node:crypto` (например `randomInt`), НЕ `Math.random`: последний предсказуем.

**Почему предварительная проверка «есть ли такой код» не заменяет индекс.**
Между `SELECT` и `INSERT` проходит время; два параллельных запроса могут
одновременно увидеть «свободно» и оба вставить. Уникальный индекс в БД —
единственная сериализованная точка истины. Поэтому стратегия: вставляем
сразу, ловим ошибку P2002 (unique violation), пробуем новый код. Цикл
ограничен (например 5 попыток), дальше — ошибка.

## Факты про zod 4 и Prisma 7 (проверено на проекте 2026-11-24)

- `z.url({ protocol: /^https?$/ })` — принимает только http/https, ftp отклоняет.
  На выходе — обычная строка (удобно для Prisma).
- `.max(2048)` чейнится после `z.url(...)` — ограничение длины.
- `z.iso.datetime()` — валидация ISO-8601 для `expiresAt`.
- Конфликт уникальности: `e instanceof Prisma.PrismaClientKnownRequestError
  && e.code === 'P2002'`, класс импортируется из generated-клиента:
  `import { Prisma } from '../generated/prisma/client.js'`.

## Задание

### 1. Схема валидации — `server/src/schemas/link.ts`

```bash
mkdir -p src/schemas src/routes
cat > src/schemas/link.ts <<'EOF'
import { z } from 'zod';

export const createLinkSchema = z.object({
  targetUrl: z.url({ protocol: /^https?$/ }).max(2048),
  expiresAt: z.iso.datetime().optional(),
});

export type CreateLinkInput = z.infer<typeof createLinkSchema>;
EOF
```

### 2. Генератор кода — `server/src/lib/code.ts`

```bash
cat > src/lib/code.ts <<'EOF'
import { randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_LENGTH = 8;

export function generateCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}
```

### 3. Сервис создания — `server/src/services/links.ts`

```bash
mkdir -p src/services
cat > src/services/links.ts <<'EOF'
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';
import { generateCode } from '../lib/code.js';
import type { CreateLinkInput } from '../schemas/link.js';

const MAX_ATTEMPTS = 5;

export async function createLink(input: CreateLinkInput) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.link.create({
        data: {
          code: generateCode(),
          targetUrl: input.targetUrl,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        },
      });
    } catch (e) {
      const isCollision =
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
      if (!isCollision || attempt === MAX_ATTEMPTS) throw e;
      // коллизия кода — пробуем следующий
    }
  }
}
EOF
```

### 4. Маршрут — `server/src/routes/links.ts`

```bash
cat > src/routes/links.ts <<'EOF'
import { Router } from 'express';
import { createLinkSchema } from '../schemas/link.js';
import { createLink } from '../services/links.js';

export const linksRouter = Router();

linksRouter.post('/', async (req, res) => {
  const parsed = createLinkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'validation_failed',
      details: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    });
    return;
  }

  const link = await createLink(parsed.data);
  res.status(201).json(link);
});
EOF
```

### 5. Подключение в `server/src/index.ts`

Добавь ДВЕ строки к существующему файлу (не перезаписывай целиком):

- после `const app = express();` → `app.use(express.json());`
- после маршрутов health → `app.use('/api/links', linksRouter);`

и один импорт вверху:

```ts
import { linksRouter } from './routes/links.js';
```

### 6. Проверка вручную

```bash
npm run typecheck
npm run dev
```

```bash
# валидный
curl -i -X POST localhost:3000/api/links \
  -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://example.com/some/very/long/path?q=1"}'

# с expiresAt
curl -i -X POST localhost:3000/api/links \
  -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://prisma.io","expiresAt":"2027-01-01T00:00:00Z"}'

# невалидные — все должны дать 400
curl -i -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"ftp://example.com"}'
curl -i -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"not-a-url"}'
curl -i -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{}'
curl -i -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://example.com/'$(printf 'a%.0s' {1..2100})'"}'
```

Последний — URL длиной >2048. Проверь также, что в БД появились строки:

```bash
docker exec -it $(docker compose ps -q postgres) psql -U linkuser -d linkshortener \
  -c 'select code, "targetUrl", "expiresAt" from "Link";'
```

### 7. Коммит и push

```bash
cd ~/Documents/shortlink
git add .
git status   # нет .env, нет generated/, нет pgtest/errtest-объектов
git commit -m "feat: POST /api/links with zod validation and code generation"
git push
```

## Критерии готовности

- [ ] 201 с созданной ссылкой (code — 8 символов из алфавита)
- [ ] Все четыре невалидных запроса → 400 с понятным телом ошибки
- [ ] Длинный URL (>2048) → 400
- [ ] Строки реально в БД (psql)
- [ ] `npm run typecheck` чистый, коммит запушен

## Способ проверки (прислать в чат)

Вывод: одного валидного `curl -i` (201), одного невалидного (400), запроса
psql со списком ссылок, `git log --oneline -1`.

## Вопросы для самопроверки

1. Почему `Math.random()` не подходит для генерации кода? Чем crypto лучше?
2. Почему «SELECT, потом INSERT, если свободно» ломается под параллельной
   нагрузкой? Что в БД гарантирует сериализацию?
3. Посчитай: при 62-символьном алфавите и длине 6 сколько комбинаций?
   Хватит ли для 10 млн ссылок с низкой вероятностью коллизии? (парадокс
   дней рождения: примерно N²/2M для M комбинаций)
4. Почему мы не делаем HTTP-запрос к targetUrl для проверки? Как называется
   класс атаки, которую это открыло бы?
5. Чем `z.infer` лучше ручного дублирования типа интерфейсом?

## Замечание о публичном запуске

Сокращатель по своей природе перенаправляет на внешний адрес. Публичный
запуск без мер против фишинга (блоклисты доменов, жалобы, CAPTCHA на создание)
превратит сервис в инструмент маскировки вредоносных ссылок. Наш проект —
закрытое учебное окружение, поэтому этим сознательно пренебрегаем, но
ограничение должно быть задокументировано (сделаем в README на дне 17).
