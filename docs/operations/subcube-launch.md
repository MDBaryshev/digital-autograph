# supcube: подготовка запуска

Обновлено: 06.12.2026. Это план подготовки, не подтверждение production.
Каноническое имя и адрес выбраны: **supcube**, `https://supcube.ru` и
`https://api.supcube.ru`. Последний read-only inventory сообщил, что
`supcube.ru` разрешается на VM `153.51.176.145`; `subcube.ru` и
`api.subcube.ru` возвращают NXDOMAIN. Эти наблюдения не означают, что DNS,
сервер или Caddy были изменены.

## Что подготовлено

Публичный бренд **supcube** и основной адрес `https://supcube.ru` с API
`https://api.supcube.ru` являются выбранным вариантом. `www.supcube.ru`
подготовлен к HTTPS перенаправлению на `supcube.ru` с сохранением пути.
Конфигурация не применена: текущий runtime и DNS не менялись.

`deploy/Caddyfile.supcube` и `deploy/supcube.env.example` — основные подготовленные
конфигурации. `deploy/Caddyfile.subcube` и `deploy/subcube.env.example` оставлены
как неиспользуемый совместимый вариант; это не второй выбранный домен.

Внутренние имена компонентов/файлов `supcube-*` и формат JSON
`supcube-wall-design` сохранены ради совместимости существующих шаблонов.
Формат JSON `supcube-wall-design` сохранён для совместимости. Пользовательские
экспортируемые файлы используют имя `supcube-*`.

Обе Caddy конфигурации включены в проверяемый набор файлов ручного релиза.
Валидатор допускает каждый файл только с его точной парой доменов и явным
`publicDomainApproved: true`; подмена домена или обычного `Caddyfile` не обходит
проверку. Наличие подготовленного файла не разрешает менять DNS, сервер или
запускать редиректы.

## Сервер и окружение

Следовать [ручному deployment runbook](deployment.md). Сначала получить
read-only inventory существующей VM, диска, контейнеров, приватного bucket,
публичного IP и действующих конфигураций. Новый сервер не является обязательным.
Старый runner и его Docker/sudo доступы не восстанавливать.

`deploy/supcube.env.example` — справочник со значениями-заглушками, не готовый
секретный env-файл. Production требует раздельной конфигурации:

- API: `WEB_ORIGIN=https://supcube.ru`,
  `TRUSTED_WEB_ORIGINS=https://supcube.ru`, собственная роль БД и ключи провайдеров.
- Web: `API_INTERNAL_URL=http://api:4000`,
  `API_PUBLIC_ORIGIN=https://api.supcube.ru`; ключи OAuth/S3 ему не нужны.
- Worker: собственная роль БД, приватное хранилище и только необходимые интеграции.
- Migration: отдельная роль мигратора. Не переиспользовать API/worker пароль.
- Caddy/Compose: `WEB_DOMAIN=supcube.ru`, `API_DOMAIN=api.supcube.ru`,
  `CADDY_CONFIG=Caddyfile.supcube`.

Ключи и пароли передаются приватно по процедуре ручного релиза, без записи
в Git, чат, логи сборки или `NEXT_PUBLIC_*`. Не копировать общий справочник
целиком во все сервисы. Не создавать новый bucket из-за изменения бренда:
сохранить существующие объекты и анонимную недоступность оригиналов.

В site JSON для разрешённого перехода нужны `domains.web: "supcube.ru"`,
`domains.api: "api.supcube.ru"`, `caddyConfig: "Caddyfile.supcube"` и явное
решение по `publicDomainApproved`. Остальные поля заполняются по реальному
inventory, не выдумываются. Release bundle собирается из чистого принятого SHA.

<a id="dns-and-https"></a>

## DNS и HTTPS

### Read-only DNS preflight

Before preparing a DNS change, record the current A, AAAA, CNAME and TTL values
for `supcube.ru`, `www.supcube.ru` and `api.supcube.ru`. Also record the active
nameservers and CAA policy, confirm account control of `supcube.ru`, and compare
every answer with the approved VM address and the current infrastructure
inventory. Resolve and document mismatches before planning a change. This check
is read-only; it does not prove that DNS was changed or that the site is ready.

The first-install planner links here and requires this check before any image
transfer or service startup.

Перед любым изменением записать прежние DNS/TTL, подтвердить управление
`supcube.ru` и сверить все поддомены с inventory. A-записи `@`, `www`, `api`
допустимо менять только по отдельному разрешению и после проверки целевого
публичного IP VM.
AAAA публиковать только при работающем IPv6; не оставлять старый адрес парковки.
DNS можно оставить у REG.RU. Открыты 80/443; SSH ограничен доверенными адресами,
PostgreSQL и внутренние порты API/Web не публикуются в интернет.

До изменения проверить Caddy конфигурацию той же версией, что на сервере.
Сначала совместимые миграции, backup и проверяемое восстановление,
затем разрешённый переход DNS/HTTPS. Проверить сертификаты всех трёх имён,
HTTP → HTTPS и `https://www.supcube.ru/...` → `https://supcube.ru/...`.
Для отката сохранить предыдущие DNS, конфигурацию и immutable image IDs.

## Вход и письма: фактические зависимости

Публичный вход реализован через Яндекс ID и подтверждённую почту с паролем.
Обе возможности выключены по умолчанию и требуют отдельного юридического и
операционного принятия. Для Яндекс ID после принятия нужны клиент, секрет и
`https://api.supcube.ru/auth/yandex/callback`; устанавливаются
`YANDEX_AUTH_ENABLED=true` и `YANDEX_AUTH_APPROVED=true`. Для почты после принятия
нужны `EMAIL_AUTH_ENABLED=true`, ключ Unisender Go и подтверждённый адрес
отправителя (`AUTH_EMAIL_FROM`), а также проверка доставки, повторов и DNS.
Секреты передавать только в приватную конфигурацию; не заполнять их заглушками.

Google удалён из публичной авторизации. Telegram доступен только для связывания
аккаунта после входа; Telegram-бот уведомлений — отдельная необязательная
интеграция. Проверить вход, отказ, повтор callback, logout и cookie на основном
домене после отдельного принятия провайдеров.

## Юридические страницы и приём пользователей

Реестр юридических документов остаётся `ready: false`. Исторические редакции
Destka, их хеши и свидетельства согласий не переписываются при смене названия.
Нужны новые проверенные редакции с supcube/supcube.ru, реальными контактами,
реквизитами, датами и заменой оставшихся URL-заглушек, затем новые идентичности
в реестрах и отдельное решение о публикации.

Пока юридические версии не утверждены, оставлять новые платежи и Free Claim
отключёнными (`DISABLE_NEW_PAYMENTS=true`, `DISABLE_FREE_CLAIMS=true`), публичные
профили/общий куб не включать. Не активировать провайдеров входа без отдельного
принятия. Первый приём пользователей с записью согласий
требует готовых документов и `FIRST_USE_ENFORCEMENT_ENABLED=true`.
Это не мешает локальной проверке интерфейса на синтетических данных.

После публикации проверить `/legal`, каждую текущую/архивную редакцию и
`/security` без cookie и авторизации; не выдавать черновики за опубликованные.

## Проверки перед выпуском

Локально выполнить `pnpm test:portable`, `pnpm typecheck`, `pnpm lint`,
`pnpm build`, `pnpm brand:check`, `pnpm security:audit`,
`pnpm security:secrets`. Для secret scan нужен Gitleaks 8.24.3.
`pnpm test:legal-pages` после сборки проверяет анонимные страницы на изолированном
HTTP fixture; он не публикует реальные документы.

В окружении с Docker дополнительно выполнить предусмотренные проектом
PostgreSQL/MinIO integration, concurrency, recovery drill, ingress и E2E проверки.
Не направлять test setup или миграции на общий/production runtime.
Только portable unit tests не доказывают корректность реальных конкурентных операций.

На разрешённом staging проверить реальный цикл
вход → загрузка → worker → модерация → размещение → история, приватность оригиналов,
доступ чужого аккаунта, истёкшие ссылки, мобильные браузеры и медленную сеть.
Платёжный путь проверять в sandbox; live платежи этим пакетом не включаются.
После выпуска зафиксировать SHA/digests, health/ready, backup/restore и доставку
оповещений по [плану приёмки](website-acceptance.md).

## Проверки

Ранее записанные числа тестов, audit и локальных проверок относятся к донорской
ветке и состоянию на 30.11.2026. Они не являются результатами проверки текущей
интегрированной основы. Перед выпуском выполнить проверки из раздела выше на
чистом принятом release SHA и записать их результаты здесь. DNS и runtime
изменения этим документом и подготовленными конфигурациями не выполнялись.
