# День 15. Graceful shutdown: умирать красиво

Статус: закрыт (2026-12-03: эксперимент до — 504 от nginx (таймаут 5s
гонялся с /slow 5s, исправлено на 3s); после фикса — {"status":"slow ok"}
при остановленных репликах; логи «SIGTERM received» + drain работает;
/slow удалён, 8/8 тестов)

Время: 2 часа.

Цель: приложение при получении SIGTERM (так Docker останавливает
контейнер) не умирает мгновенно, а завершает начатые запросы, закрывает
соединения с БД и Redis и только потом выходит. Без этого каждый
`docker stop` и каждый деплой обрывает запросы пользователей на
полуслове.

## Теория (подробно в `theory/day-15.md`)

**Что происходит при `docker stop`:** Docker шлёт процессу SIGTERM,
ждёт 10 секунд, потом SIGKILL (убийство без предупреждения). У нас
есть 10 секунд на красивую смерть — или SIGKILL оборвёт всё.

**Без обработчика:** процесс умирает мгновенно. Запрос, который
выполнялся в этот момент (например, писал в БД), обрывается —
клиент получает обрыв соединения, а не ответ. Соединения с БД/Redis
остаются «висеть» до таймаута на той стороне.

**С graceful shutdown:** получив SIGTERM, приложение (1) перестаёт
принимать НОВЫЕ соединения, (2) дожидается завершения текущих запросов,
(3) закрывает пулы БД/Redis, (4) выходит с кодом 0. Клиенты текущих
запросов получают честные ответы.

**Зачем это при репликах:** деплой = перезапуск реплик по очереди
(rolling update). Если каждая реплика умирает красиво, пользователи
не замечают деплоя вообще. Это последний кусок отказоустойчивости.

## Задание

### 1. Текущее поведение: смотрим на грубую смерть

Сначала увидим проблему. Добавим временно медленный endpoint, чтобы
поймать запрос «в полёте». В `src/index.ts` после `/health/live`:

```ts
app.get('/slow', async (_req, res) => {
  await new Promise((r) => setTimeout(r, 5000)); // 5 секунд работы
  res.json({ status: 'slow ok' });
});
```

Пересобери и подними lb-стек, затем:

```bash
cd ~/Documents/shortlink/server && docker build -t linkshortener:latest . && cd ..
docker compose -f docker-compose.lb.yml up -d app1 app2
sleep 3

# запрос уходит в "полёт" на 5 секунд
curl -s localhost:8080/slow &
CURL_PID=$!

# пока он летит — останавливаем реплики
sleep 1
docker stop shortlink-lb-app1-1 shortlink-lb-app2-1

wait $CURL_PID
echo "curl завершился с кодом $?"
```

Ожидаю: curl завершится с ошибкой (код 52 «Empty reply» или 56
«connection reset») — запрос оборвался на полуслове. Это и есть
грубая смерть.

### 2. Graceful shutdown — `src/index.ts`

Замени блок запуска (в конце файла) на:

```ts
if (process.env.NODE_ENV !== 'test') {
  const port = process.env.PORT ?? 3000;

  await connectRedis();

  const server = app.listen(port, () => {
    console.log(`listening on ${port}`);
  });

  async function shutdown(signal: string) {
    console.log(`${signal} received, shutting down gracefully`);

    // 1. перестаём принимать новые соединения,
    //    дожидаемся текущих запросов
    server.close(async () => {
      // 2. закрываем пулы соединений
      await prisma.$disconnect();
      const { redis } = await import('./lib/redis.js');
      if (redis.isOpen) await redis.disconnect();
      console.log('shutdown complete');
      process.exit(0);
    });

    // 3. страховка: если за 8 секунд не закрылись — выходим сами,
    //    не дожидаясь SIGKILL от Docker (10s)
    setTimeout(() => {
      console.error('forced shutdown after timeout');
      process.exit(1);
    }, 8000);
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
```

Разбор трёх частей:

1. `server.close(callback)` — Node перестаёт принимать новые
   соединения и вызывает callback, когда все текущие запросы
   завершатся. Уже принятые запросы дорабатывают честно.
2. В callback — закрытие пулов (`$disconnect`, `redis.disconnect`).
   Без этого пулы остаются висеть, и Postgres/Redis держат мёртвые
   соединения до своих таймаутов.
3. `setTimeout(8000)` — страховка. Docker даёт 10 секунд до SIGKILL.
   Если запросы зависли и close() не вызывается — выходим сами на
   8-й секунде, контролируемо, с логом.

### 3. Тот же эксперимент — теперь красиво

Пересобери, подними, повтори шаг 1:

```bash
cd ~/Documents/shortlink/server && docker build -t linkshortener:latest . && cd ..
docker compose -f docker-compose.lb.yml up -d app1 app2
sleep 3

curl -s localhost:8080/slow &
CURL_PID=$!
sleep 1
docker stop shortlink-lb-app1-1 shortlink-lb-app2-1
wait $CURL_PID
echo "curl завершился с кодом $?"
```

Ожидаю теперь: curl **успешно** получает `{"status":"slow ok"}` —
запрос дождался ответа, потому что реплика, получив SIGTERM,
доработала его до конца. А в логах реплики:

```bash
docker logs shortlink-lb-app1-1 2>&1 | grep -i 'shut\|SIGTERM'
```

— строки «SIGTERM received, shutting down gracefully» и «shutdown complete».

### 4. Убрать временный endpoint

`/slow` был нужен только для эксперимента. Удали его из `src/index.ts`
(или оставь под `NODE_ENV !== 'production'` — но проще удалить:
мёртвый код не нужен).

### 5. Коммит и push

```bash
cd ~/Documents/shortlink
git add server/src/index.ts
git commit -m "feat: graceful shutdown on SIGTERM/SIGINT, drain + pool cleanup"
git push
```

## Критерии готовности

- [ ] До фикса: `/slow` обрывается при `docker stop` (curl ошибка)
- [ ] После фикса: `/slow` дожидается ответа при `docker stop`
- [ ] В логах реплики: «shutting down gracefully» и «shutdown complete»
- [ ] `/slow` удалён из кода
- [ ] `npm test` зелёный, typecheck чистый
- [ ] Коммит запушен

## Способ проверки (прислать в чат)

Вывод: curl-код до и после фикса, строки лога про shutdown,
сводка `npm test`.

## Вопросы для самопроверки

1. Чем SIGTERM отличается от SIGKILL и сколько времени даёт Docker
   между ними?
2. Что делает `server.close()` с НОВЫМИ и с ТЕКУЩИМИ соединениями?
3. Зачем страховочный `setTimeout(8000)`, если есть `server.close()`?
4. Почему пулы БД/Redis закрывают в callback `server.close()`, а не
   сразу при SIGTERM?
5. Как graceful shutdown связан с rolling update (деплоем без
   простоя)?
