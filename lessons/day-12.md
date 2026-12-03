# День 12. GitHub Actions: CI-пайплайн

Статус: закрыт (2026-12-03: CI #2 зелёный после двух итераций —
замена eslint→oxlint из-за TS 7, порядок generate перед typecheck;
оба инцидента разобраны как учебные кейсы)

Время: 2 часа.

Цель: каждый push и pull request автоматически проверяется: установка
зависимостей по lock-файлу (`npm ci`), линт, типы, тесты (с
Testcontainers!). Зелёный пайплайн = код можно мерджить. Красный = нет.

## Теория (кратко, подробно в `theory/day-12.md`)

**CI — это договор.** «Код в main всегда проходит проверки». Договор
выполняется роботом на чистой машине, а не твоей памятью. Локально
проверки можно пропустить случайно; в CI — нельзя.

**Чистая машина — главная ценность.** Твой Mac «знает» слишком много:
node_modules, .env, кэши. CI начинает с нуля: если работает там —
воспроизводимо у всех. Классика «у меня работало» умирает здесь.

**Порядок шагов = скорость обратной связи.** Дешёвые проверки раньше
(typecheck, lint — секунды), дорогие позже (тесты с Docker — минуты).
Упал typecheck — не жжём время на тесты.

**npm ci, не npm install.** В CI ставим ровно lock-файл. Иначе CI
проверяет не тот код, что у тебя.

## Задание

### 1. Файл пайплайна — `.github/workflows/ci.yml`

```bash
mkdir -p .github/workflows
cat > .github/workflows/ci.yml <<'EOF'
name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  check:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: server

    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 26
          cache: npm
          cache-dependency-path: server/package-lock.json

      - name: Install dependencies
        run: npm ci

      - name: Typecheck
        run: npm run typecheck

      - name: Lint
        run: npm run lint

      - name: Generate Prisma client
        run: npx prisma7 generate

      - name: Test
        run: npm test
        env:
          NODE_ENV: test
EOF
```

Разбор по строкам (прочти, это важно):

- `on: push/pull_request` — когда запускать.
- `working-directory: server` — все команды в папке server (монорепо!).
- `actions/setup-node` с `cache: npm` — кэширует npm по хешу
  package-lock.json: повторные прогоны быстрее на минуту.
- `npm ci` — ровно lock-файл.
- Порядок: install → typecheck → lint → generate → test.
- `prisma7 generate` ПЕРЕД тестами — generated-клиента нет в git
  (помнишь день 2!), его надо создать на чистой машине.
- Testcontainers работают на GitHub-раннере из коробки: там есть Docker.

### 2. Локальная проверка перед push

```bash
cd ~/Documents/shortlink/server
npm run typecheck && npm run lint && npm test
```

Если lint падает (мы его неделю не гоняли) — чини сейчас, иначе CI
упадёт на первом же прогоне. Типичные жалобы eslint: неиспользуемые
переменные, `any`. Если конфигурация eslint отсутствует — скажи, добавим.

### 3. Коммит и наблюдение

```bash
cd ~/Documents/shortlink
git add .github/workflows/ci.yml
git commit -m "ci: github actions — typecheck, lint, tests on push"
git push
```

Затем открой GitHub → вкладка **Actions**. Через секунд 30–60 появится
запуск. Жёлтый кружок — идёт, зелёная галка — прошёл, красный крест —
упал. Открой запуск — там логи каждого шага.

Первый прогон может упасть — это нормально и даже полезно (увидишь,
что CI ловит реальные проблемы). Пришли текст ошибки — разберём.

### 4. Бейдж в README (по желанию, 2 минуты)

GitHub → Actions → выбери workflow → «...» → Create status badge.
Вставь markdown в README.md — зелёная плашка «CI: passing» в шапке
репозитория.

## Критерии готовности

- [ ] `.github/workflows/ci.yml` закоммичен и запушен
- [ ] Вкладка Actions показывает запуск
- [ ] Все шаги зелёные (или понятно, на чём упало — пришли лог)
- [ ] Локально `typecheck && lint && test` — зелёные

## Способ проверки (прислать в чат)

Скриншот или текст: статус запуска в Actions (зелёный/красный + на
каком шаге упал, если упал).

## Вопросы для самопроверки

1. Почему `npm ci`, а не `npm install` в CI?
2. Почему typecheck/lint идут раньше тестов?
3. Зачем на чистой машине отдельный шаг `prisma7 generate`?
4. Что кэширует `cache: npm` и от чего зависит ключ кэша?
5. Почему «работает локально» и «работает в CI» — разные утверждения?
