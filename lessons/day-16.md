# День 16. Нагрузочные эксперименты: ищем узкое место

Статус: выдано

Время: 2.5 часа.

Цель: провести серию нагрузочных экспериментов на стеке с балансировкой
и найти хотя бы одно узкое место — с цифрами, а не ощущениями. Главный
эксперимент: 1 реплика против 2 — вырастет ли пропускная способность?

## Теория (подробно в `theory/day-16.md`)

**Узкое место — это звено, которое насыщается первым.** Цепочка:
k6 → Nginx → реплика Express → Redis/Postgres. У каждого звена свой
предел. Пропускная способность всей цепи = пропускная способность
САМОГО МЕДЛЕННОГО звена. Остальные простаивают.

**Как найти узкое место:** меняешь одно звено (добавил реплику) и
смотришь на результат. Пропускная способность выросла — узким было
то, что ты размножил. Не выросла — узкое место в другом звене, ищи
дальше. Это называется «эксперимент с одной переменной».

**Симптомы насыщения:** CPU звена ~100%, растущая очередь (задержка
растёт при той же нагрузке), ошибки таймаутов. Смотрим `docker stats`
— CPU и память каждого контейнера в реальном времени.

**Честность измерений:** генератор (k6) на той же машине — сам может
быть узким местом. Если k6 ест 100% CPU — ты измеряешь k6, а не
сервис. Смотри и на его загрузку тоже.

## Задание

### 1. Подготовка: свежие коды для lb-стека

lb-база отдельная, кодов в ней нет. Создай 100 кодов через Nginx:

```bash
cd ~/Documents/shortlink
> k6/codes-lb.json
echo '[' > k6/codes-lb.json
for i in $(seq 1 100); do
  CODE=$(curl -s -X POST localhost:8080/api/links -H 'Content-Type: application/json' \
    -d "{\"targetUrl\":\"https://lb-load.example.com/$i\"}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
  [ $i -lt 100 ] && echo "\"$CODE\"," >> k6/codes-lb.json || echo "\"$CODE\"" >> k6/codes-lb.json
done
echo ']' >> k6/codes-lb.json
python3 -c "import json; print('кодов:', len(json.load(open('k6/codes-lb.json'))))"
```

### 2. Сценарий k6 для lb — `k6/redirects-lb.js`

```bash
cat > k6/redirects-lb.js <<'EOF'
import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';

export const options = {
  vus: 200,          // больше, чем в дне 10 — ищем предел
  duration: '30s',
};

const codes = new SharedArray('codes', () => JSON.parse(open('./codes-lb.json')));

export default function () {
  const code = codes[Math.floor(Math.random() * codes.length)];
  const res = http.get(`http://localhost:8080/${code}`, { redirects: 0 });
  check(res, { 'status is 302': (r) => r.status === 302 });
}
EOF
```

### 3. Эксперимент А: ОДНА реплика

Останавливаем app2, чтобы трафик шёл только в app1:

```bash
docker stop shortlink-lb-app2-1
docker exec $(docker compose -f docker-compose.lb.yml ps -q redis) redis-cli FLUSHALL

# в одном терминале — следим за CPU (оставь работать):
docker stats --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'

# в другом — прогон:
k6 run k6/redirects-lb.js 2>&1 | grep -E 'http_reqs|iteration_duration|http_req_failed'
```

Запиши: RPS, p95, p99, и ГЛАВНОЕ — CPU app1, nginx, postgres, redis,
k6 (в момент прогона из docker stats).

### 4. Эксперимент Б: ДВЕ реплики

```bash
docker start shortlink-lb-app2-1
sleep 3
docker exec $(docker compose -f docker-compose.lb.yml ps -q redis) redis-cli FLUSHALL
k6 run k6/redirects-lb.js 2>&1 | grep -E 'http_reqs|iteration_duration|http_req_failed'
# снова смотри docker stats
```

Запиши те же цифры.

### 5. Анализ: что показал эксперимент

Заполни таблицу в `lessons/notes.md`:

```
| Метрика        | 1 реплика | 2 реплики | вывод |
|----------------|-----------|-----------|-------|
| RPS            |           |           |       |
| p95            |           |           |       |
| CPU app1       |           |           |       |
| CPU app2       |           |           |       |
| CPU nginx      |           |           |       |
| CPU postgres   |           |           |       |
| CPU k6 (примерно) |        |           |       |
```

Интерпретация:

- **RPS вырос почти вдвое, CPU app1 был ~100% в А** → узкое место был
  ОДИН Node-процесс (одно ядро). Реплики решили. Классический результат.
- **RPS НЕ вырос** → узкое место в другом звене. Смотри, чей CPU ~100%
  в обоих экспериментах: nginx? k6? loopback-сеть Docker Desktop на Mac
  (известное ограничение — сеть через виртуалину)?
- **p95 вырос при том же RPS** → очередь растёт, звено на пределе.

### 6. Второе узкое место (бонус)

Если RPS вырос с репликами — найди СЛЕДУЮЩЕЕ узкое место: подними VUs
до 400 (`vus: 400` в сценарии) и повтори эксперимент Б. Что насытилось
теперь? Часто это k6 (генератор) или loopback-сеть Docker Desktop —
и это честный ответ: «дальше упираемся в генератор, а не в сервис».

Запиши вывод в notes.md: «узкое место №1 — ..., узкое место №2 — ...».

### 7. Коммит и push

```bash
cd ~/Documents/shortlink
git add k6/ lessons/notes.md
git commit -m "test: load experiments — 1 vs 2 replicas, bottleneck analysis"
git push
```

## Критерии готовности

- [ ] `k6/codes-lb.json` — 100 кодов
- [ ] Эксперимент А (1 реплика): RPS, p95, CPU всех звеньев записаны
- [ ] Эксперимент Б (2 реплики): те же цифры
- [ ] Таблица в notes.md заполнена
- [ ] Вывод: какое звено — узкое место, и чем это доказано (цифры CPU)
- [ ] Коммит запушен

## Способ проверки (прислать в чат)

Таблицу из notes.md + один вывод: «узкое место — X, потому что Y».

## Вопросы для самопроверки

1. Почему пропускная способность цепи равна самому медленному звену?
2. Эксперимент «1 vs 2 реплики» вырос вдвое — что это доказывает?
   Не вырос — что искать?
3. Почему CPU k6 надо смотреть наравне с CPU сервиса?
4. Что такое «эксперимент с одной переменной» и почему менять два
   звена сразу — плохая идея?
5. Почему loopback-сеть Docker Desktop на Mac — частое узкое место
   в локальных нагрузочных тестах?
