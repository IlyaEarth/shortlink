# База знаний по технологиям

Разборы технологий простым языком: что это, зачем, как устроено под
капотом, подводные камни. Это не задания (`lessons/`) и не теория к
конкретному дню (`theory/`) — это энциклопедия, к которой можно вернуться
в любой момент.

## Как устроена

Статьи разложены по технологиям, одна статья = один крупный аспект:

```
knowledge/
├── README.md                 ← ты здесь
├── docker/
│   ├── volumes.md            ← тома данных
│   └── images-containers-networks.md
├── postgres/
│   └── indexes-and-pools.md  ← индексы + пулы соединений
├── redis/
│   └── basics.md             ← типы, стратегии кэша, камни
├── nodejs/
│   └── event-loop.md
├── http/
│   └── methods-statuses-headers.md
├── git/
│   └── common-pitfalls.md
├── typescript/
│   └── strict-and-erasure.md
├── express/
│   └── middleware.md
├── prisma/
│   └── orm-and-migrations.md
└── npm/
    └── packages-and-lockfile.md
```

## Правила статей

- Пишем простым языком, с аналогиями и схемами.
- Каждая статья отвечает: что это → зачем → как устроено → где подвох.
- Связь с проектом обязательна: где мы это используем или почему НЕ
  используем.
- Если разбор родился из вопроса в чате — фиксируем здесь, чтобы не
  потерялся.
- Подводные камни приводим на реальных инцидентах проекта, если они были.

## Индекс статей

| Технология | Статья | О чём |
|---|---|---|
| Docker | [volumes](docker/volumes.md) | Тома: что это, три судьбы, почему у Redis volume нет |
| Docker | [images & networks](docker/images-containers-networks.md) | Слои образов, compose, localhost-ловушка, порты |
| PostgreSQL | [indexes & pools](postgres/indexes-and-pools.md) | B-tree, EXPLAIN, singleton-пул, max_connections |
| Redis | [basics](redis/basics.md) | Типы данных, стратегии кэша, stampede, eviction |
| Node.js | [event loop](nodejs/event-loop.md) | Фазы цикла, I/O vs CPU, непойманные rejection'ы |
| HTTP | [methods & statuses](http/methods-statuses-headers.md) | Идемпотентность, коды ошибок, заголовки, CORS-затравка |
| Git | [pitfalls](git/common-pitfalls.md) | Снимки vs диффы, .gitignore, force-push, секреты |
| TypeScript | [strict & erasure](typescript/strict-and-erasure.md) | Стирание типов, strictNullChecks, опасность `as` |
| Express | [middleware](express/middleware.md) | Стек, порядок, async-ошибки, Router, камни |
| Prisma | [orm & migrations](prisma/orm-and-migrations.md) | v7-архитектура, P2002, N+1, singleton |
| npm | [packages & lockfile](npm/packages-and-lockfile.md) | Semver, npm ci, теги — не версии, скрипты |
| Логирование | [pino](logging/pino.md) | Структурированные JSON-логи, уровни, контекст полями, pino-http, ловушки спама и секретов |

## Чего здесь пока нет (план)

- Тестирование (jest, testcontainers, изоляция) — после дня 9
- Логирование (Pino, уровни, структурированные логи) — после дня 9
- Nginx (reverse proxy, балансировка) — неделя 4
- k6 (нагрузочное тестирование) — день 10
