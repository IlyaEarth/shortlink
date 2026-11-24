# День 2. Prisma: модель Link, миграция, /health/ready

Статус: закрыт (коммиты `2f3d0c0`, `bd4898e`, запушено)

Время: 2–2.5 часа.

Цель: таблица `Link` в PostgreSQL, созданная миграцией (не руками в psql),
и endpoint `/health/ready`, который реально проверяет связь с БД.

## Теория

- **Миграция — это код.** `prisma migrate dev` сравнивает schema.prisma с БД,
  генерирует SQL-файл в `prisma/migrations/` и применяет его. Свежая БД
  разворачивается прогоном всей истории. `db push` историю не хранит — не используем.
- **Singleton-клиент.** `PrismaClient` держит пул соединений. Клиент на запрос =
  пул на запрос = Postgres упирается в лимит. Один клиент на процесс.
- **Два `.env`.** Корневой — собственность Docker Compose (креды Postgres).
  `server/.env` — собственность приложения (DATABASE_URL, PORT).

## Важные факты про Prisma 7 (обновлено 2026-11-24, после инцидента с тегами)

- Клиент: `@prisma/client@^7` + `@prisma/adapter-pg@^7` + `pg`.
- CLI для проектов на v7 — отдельный пакет `@prisma/prisma7@7`, бинарь `prisma7`.
  Команды только через `npx prisma7 ...` (plain `prisma` теперь резолвится в 8,
  у неё другая модель: contract/migration plan — `migrate dev` там нет).
- Теги npm (`latest`, `prev`) мутабельны — второй урок «не доверяй тегам».
- `new PrismaClient()` без driver adapter бросает ошибку.
- `url` запрещён внутри schema.prisma (P1012). Строка подключения — в адаптер в коде.

## Задание

### 1. Зависимости (из `server/`)

```bash
cd ~/Documents/shortlink/server
npm uninstall prisma            # если успел поставить — убираем двусмысленность
npm install --save-dev @prisma/prisma7@7 @types/pg
npm install @prisma/client@^7 @prisma/adapter-pg@^7 pg dotenv
npm pkg set scripts.db:migrate="prisma7 migrate dev"
```

### 2. Скаффолд

```bash
npx prisma7 init --output src/generated/prisma
```

Приведи `server/.env` к виду (креды — строго из корневого `.env`):

```
DATABASE_URL="postgresql://linkuser:change-me@localhost:5432/linkshortener"
```

### 3. Модель Link — `server/prisma/schema.prisma`

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

model Link {
  id        String    @id @default(cuid())
  code      String    @unique @db.VarChar(16)
  targetUrl String    @db.VarChar(2048)
  isActive  Boolean   @default(true)
  createdAt DateTime  @default(now())
  expiresAt DateTime?
}
```

### 4. Миграция

```bash
npx prisma7 migrate dev --name init
npx prisma7 generate
```

Проверка таблицы:

```bash
docker exec -it $(docker compose ps -q postgres) psql -U linkuser -d linkshortener -c "\d"
docker exec -it $(docker compose ps -q postgres) psql -U linkuser -d linkshortener -c 'select * from "Link";'
```

### 5. Singleton-клиент — `server/src/lib/prisma.ts`

```ts
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const adapter = new PrismaPg({ connectionString });

export const prisma = new PrismaClient({ adapter });
```

### 6. /health/ready — `server/src/index.ts` целиком

```ts
import 'dotenv/config';
import express from 'express';
import { prisma } from './lib/prisma.js';

const app = express();
const port = process.env.PORT ?? 3000;

app.get('/health/live', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/health/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});

app.listen(port, () => {
  console.log(`listening on ${port}`);
});
```

Эксперимент: `docker compose stop postgres` → `curl -i localhost:3000/health/ready`
должен вернуть 503, затем `docker compose start postgres` → снова 200.

### 7. Generated-код в git не идёт

```bash
cd ~/Documents/shortlink
printf 'server/src/generated/\n' >> .gitignore
```

### 8. Коммит и push

```bash
git add .
git status   # нет .env (ни корневого, ни server/), нет generated/
git commit -m "feat: Link model, initial migration, readiness probe"
git push
```

## Критерии готовности

- [ ] `server/prisma/migrations/` содержит SQL-файл создания таблицы
- [ ] `psql \d` показывает `Link` с полями из схемы
- [ ] `curl -i /health/ready` → 200; после `stop postgres` → 503; после `start` → 200
- [ ] `npm run typecheck` чистый
- [ ] коммит запушен

## Способ проверки (прислать в чат)

Вывод: `ls server/prisma/migrations/`, `psql -c "\d"`, оба `curl -i /health/ready`
(БД жива и остановлена), `git log --oneline -1`.

## Вопросы для самопроверки

1. Чем `migrate dev` отличается от `db push` и почему выбрали migrate?
2. Что случится с Postgres, если создавать `PrismaClient` на каждый запрос?
3. Куда в Prisma 7 делся `url` из schema.prisma — и как адаптер узнаёт строку подключения?
4. Зачем `@unique` на `code`, если «при создании мы всё равно проверим уникальность»?
5. Почему `/health/ready` дёргает БД, а `/health/live` — нет? Кто и когда их спрашивает?

## Известные зоны трения

- `P1001` — не достучались до адреса: смотреть порт/хост в `DATABASE_URL`.
- `P1010` — сервер ответил, доступ запрещён: почти всегда рассинхрон паролей
  между `server/.env` и кредами, которые контейнер усвоил при СОЗДАНИИ volume.
  Диагностика: `docker exec $(docker compose ps -q postgres) printenv POSTGRES_PASSWORD`
  + TCP-тест через `pg` с хоста. Лечение: вровнять пароль или `down -v` + `up -d`.
- typecheck ругнётся на `src/generated` → прислать ошибку, это известное место в v7.

## Разбор инцидента (2026-11-24)

День 2 съёл много времени на три вещи: (1) npm-теги поплыли — Prisma 8 GA,
plain `prisma` больше не имеет `migrate dev`, CLI v7 теперь `@prisma/prisma7`;
(2) пароль в корневом `.env` менялся после первого запуска контейнера — volume
не пересоздался, контейнер хранил старый пароль → P1010; (3) placeholder
`DATABASE_URL` от `prisma7 init` указывал на несуществующий локальный порт
51213 → P1001. Вывод: секреты в одном месте, теги npm не доверять, диагностика
— от простого (что в файлах) к сложному (что в логах контейнера).
