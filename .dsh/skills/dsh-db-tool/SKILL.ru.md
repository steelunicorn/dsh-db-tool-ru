---
name: dsh-db-tool
description: "Навык разработки dsh-db-tool-ru (TypeScript-плагин DSH, предоставляющий инструмент DatabaseManager для работы с базами данных). Применяется при разработке, добавлении и изменении девяти адаптеров баз данных (mysql/postgresql/oracle/sqlite/dmdb/gaussdb/mongodb/redis/sqlserver), при написании кода, зависящего от диалекта SQL, при реализации и отладке переноса данных, при обработке различий между базами (кавычки в идентификаторах, пакетная запись, человекочитаемые ошибки) и при изменении API-маршрутов и конфигурации store в этом репозитории. Также применяется для работы над интерфейсом client/client.js (три словаря, спецификации на уровне исходников, скриншоты предпросмотра), для поддержки групп и override Dependabot с пересборкой vendor-бандлов, для переноса коммитов upstream и для пересборки и установки бандла плагина в профиль DSH."
disable-model-invocation: false
---

# Навык разработки dsh-db-tool

> Языки: [English](SKILL.md) · русский (этот файл) · [简体中文](SKILL.zh.md)

## Карта модулей

| Путь | Ответственность |
| --- | --- |
| `lib/index.ts` | Точка входа плагина. `export const inject = ['webServer', 'sessions', 'tools', 'connection']`; `ctx.webServer.register({kind:'prefix', path:'/dsh-db-tool/api'})` монтирует HTTP; `ctx.tools.register` регистрирует инструмент `DatabaseManager` (`timeoutMs: 90_000`, шесть действий: `list_connections`/`query`/`execute`/`schema`/`preview`/`run_script`); `ctx.effect` завершается вызовом `service.dispose()`. `projectPath` берётся только из `session.header.cwd`, никогда из самоотчёта модели. **Экспорт по умолчанию запрещён** — `unwrapExports()` в cordis предпочитает `exports.default`, и форма «голая функция» теряет именованный экспорт `inject`, выдавая `cannot get property "webServer" without inject`, при этом плагин так и не активируется |
| `lib/http/index.ts` | Слой диспетчеризации API-маршрутов (только маршрутизация и параметры, бизнес-логика вынесена в менеджер); `isTrustedRequest` выполняет проверку Host/Origin, `MAX_JSON_BODY_BYTES` 2MB |
| `lib/manager.ts` | `DbToolService`: аудит (`audit`), авторизация (`authorize`), преобразование ошибок (`toDriverError`), `DbToolError`; `handleToolAction` — точка входа диспетчеризации для действий инструмента, вызываемых моделью |
| `lib/guard/index.ts` | Классификация риска операторов + одноразовые учётные данные подтверждения (см. следующий раздел) |
| `lib/script/runner.ts` | Исполнитель дочернего процесса `run_script` (родительская сторона): `fork` + флаг модели разрешений + белый список переменных окружения + SIGKILL по таймауту |
| `lib/script/worker.cjs` | Воркер `run_script` (дочерняя сторона): новая область `vm.runInNewContext`, инжектируются только `db`/`console`; вызовы `db` возвращаются в родительский процесс по IPC и проходят полную цепочку guard/audit |
| `lib/adapters/index.ts` | Единая точка входа `getAdapter(kind)`; отсутствующий драйвер единообразно приводит к `driverMissingError(kind, cause?)` |
| `lib/adapters/<kind>/index.ts` | Адаптеры диалектов: mysql, postgresql, oracle, sqlite, dmdb, gaussdb, mongodb, redis, sqlserver (девять баз данных, реестр в `LOADERS` из `lib/adapters/index.ts`) |
| `lib/adapters/types.ts` | Единый контракт адаптера `DatabaseAdapter`: `query`/`execute`/`listDatabases`/`listTables`/`describeTable`/`previewRows`/`testConnect`/`close`, необязательные `listSchemas?`/`searchTables?`/`tx?` |
| `lib/adapters/sql-shared/common.ts` | Общие утилиты SQL: `assertIdent`, `quoteIdent`, `clampLimit`, `clampOffset`, `normalizeCell`, `humanize` (горячая точка с высокой входящей связностью — перед изменением проверять всех вызывающих) |
| `lib/adapters/sql-shared/pg-like.ts` | Общая реализация для PostgreSQL/GaussDB: `normalizeUrl` (разбор и пересборка URL с несколькими хостами), `pickHost` (выбор хоста для проверки доступности), `createPgLikeAdapter`, `TxHandle` |
| `lib/adapters/transfer/` | Модель переноса `model.ts` (`TransferCursor`/`TransferRow`/`readBatch`) + `kinds/` (семь реализаций — mongo, mysql, oralike, pg, sqlite, sqlserver, redis — покрывающих девять видов; недавно добавленный `kinds/redis.ts` — урезанная реализация для фиксированной таблицы-конверта Redis `__redis_keys`) |
| `lib/transfer.ts` | Оркестратор переноса `startTransferTask`: параллелизм на уровне таблиц + большие таблицы шардируются параллельно по `keyAt`; предел параллелизма `MAX_TRANSFER_TASKS = 8` |
| `lib/store/index.ts` | Агрегат `DbToolStore`: корень данных `<My Documents>/DSH/db-tool` (каталог `0700`, тот же корень, что и у `transfer-log.jsonl`); приоритет разрешения: явный `homeDir` (инъекция в тестах) > `DSH_DB_TOOL_DIR` > `<My Documents>/DSH`. «My Documents» разрешается через `documentsDir()` (`transfer-history.ts`, Windows Shell API `GetFolderPath`) с автоматическим следованием перенаправлению; старое расположение `$DSH_HOME/db-tool` переносится пофайлово при первом запуске (`migrateLegacyDir`, пропускается, если целевой каталог существует, старые файлы сохраняются), а при инжектированном `homeDir` перенос пропускается |
| `lib/store/io.ts` | `writeJsonAtomic` (атомарная запись: временный файл + переименование), `readJson`, `chmodBestEffort` |
| `lib/store/connections.ts` | Метаданные подключений (без паролей) + `redactUrl`, `mergeUrlCredentials`, `DuplicateConnectionError` |
| `lib/store/secrets.ts` | `SecretsBox`: пароли и полные URL, записываются в `secrets.json` (`0600`), открытый текст никогда не покидает хранилище |
| `lib/store/grants.ts` | Разрешения подключений на уровне проекта `grants.json` |
| `lib/store/audit.ts` | `AuditLog` — журнал только на дозапись `audit.jsonl` |
| `lib/store/transfer-history.ts` | `TransferLog` → `transfer-log.jsonl`, тот же корень, что и `db-tool/` (`<My Documents>/DSH/`); экспортирует `documentsDir()` для повторного использования хранилищем; под vitest (`VITEST=true`) пишет во временный корень данных, чтобы не загрязнять настоящий каталог Documents |
| `lib/store/normalize.ts` | `normalizeProjectKey` (высокая входящая связность: кроссплатформенная нормализация путей) |
| `lib/store/export-crypto.ts` | `encryptPayload`/`decryptPayload` — межмашинное шифрование парольной фразой при экспорте и импорте подключений |
| `scripts/` | `build-mongodb.mjs`/`build-sqlserver.mjs`/`build-codemirror.mjs` (артефакты esbuild), `hotfix-core.mjs` (ядро хотфиксов хоста), `apply-dsh-hotfix.ps1`/`.sh`, `diag-profile.mjs`, `verify-host.mjs`, `fix-dsh-install.ps1` |
| `patches/` | Патчи хотфиксов для хоста DSH `dsh-app-boot`, выбираемые по версии хоста взаимно однозначно (см. следующий раздел) |
| `assets/` | `feature-flow.png`/`.html` — схема потока функций, используемая в README |
| `tools/` | Одноразовые Node-утилиты: `preview-form.mjs`, `preview-project-hint.mjs` (извлекают реальный массив CSS из `client/client.js`, пишут `.preview/*.html` для скриншотов); временные скрипты правок лежат здесь и после использования удаляются или остаются неотслеживаемыми |
| `.github/workflows/` | `ci.yml` (матрица Node 22/24: `npm ci` → `npm run build` → typecheck → test), `publish.yml` (релиз только при изменении версии) |
| `.github/dependabot.yml` | Сгруппированные npm-обновления: существующая группа `stryker`, плюс `dev-minor-patch` (development, minor+patch) и `runtime-minor-patch` (dependencies/optionalDependencies, minor+patch); проверять перед коммитом и следить за workflow `npm_and_yarn`, а не только за CI |
| `client/client.js` | Фронтенд боковой панели (один файл ~330 КБ): три словаря `zh`/`en`/`ru`, значок версии, получаемый из `/api/version`, спецификации на уровне исходников в `tests/client`; загружает редактор во время исполнения через `require("../vendor/codemirror-sql.cjs")`; при ошибке загрузки деградирует до обычной textarea (одноэлементный промис сбрасывается в null, чтобы разрешить повторную попытку), обращается только к своим эндпоинтам `/dsh-db-tool/api/...` и никогда не исполняет полученный код через `Function` |
| `tests/` | Наборы vitest: `adapters-sql`(22), `store`(11), `adapters-nosql-ent`(8), `client`(21), `tool`(7), `guard`(3), `http`(3), `e2e-mock`(3), `plugin`(2), `scripts`(1); полный прогон — 1707 случаев (1670 passed / 37 skipped / 0 failed, измерено 2026-11-26); мутационное тестирование `stryker.config.json` в корне репозитория (мутирует только `lib/index.ts` и `lib/http/index.ts`) |

Поверхность API (`lib/http/index.ts`, реальные пути несут префикс `/dsh-db-tool`): `/api/state`, `/api/version`, `/api/project-context`, `/api/connections` (CRUD + `/export`, `/import` — межмашинный перенос с шифрованием парольной фразой), `/api/test-draft`, `/api/grants`, `/api/databases`, `/api/tables`, `/api/schemas`, `/api/schema`, `/api/search-tables`, `/api/preview`, `/api/query`, `/api/execute`, `/api/script`, `GET/PUT /api/transfer-config` (конфигурация переноса, сохраняемая на проект, автосохранение, восстановление при перезапуске, очистка при недействительном подключении), `/api/transfer/start`, `/api/transfer/live`, `/api/transfer-log`, `/api/transfer-history`, `/api/transfer-history/clear`, `/api/console/begin|exec|commit|rollback` (закреплённое подключение, begin выдаёт токен, чтения внутри транзакции должны идти через то же подключение), `/api/audit`. Новые маршруты должны синхронизировать контрактные утверждения в `tests/http/api.spec.ts`.

### guard: классификация риска и учётные данные подтверждения

`classifyStatement(kind, statement, op)` — единственная точка входа классификации, возвращает `{ level: 'danger'|'warning'|'none', reason?: string }`, диспетчеризуясь по виду в `classifySql`/`classifyRedis`/`classifyMongo`.

| Измерение | Правило | Уровень |
| --- | --- | --- |
| Белый список чтения | Совпадение первого слова с `SQL_READ_HEADS` (`select/with/show/describe/desc/explain/use/set/help/table`) | Продолжить подклассификацию, иначе считается неизвестным |
| Опасность, скрытая в теле чтения | `SQL_HIDDEN_DANGER_RE`: несколько операторов, `INTO OUTFILE/DUMPFILE`, `LOAD_FILE(`, `SET GLOBAL/PERSIST`, `FOR UPDATE` | danger |
| Запись, скрытая в теле чтения | `SQL_WRITE_BODY_RE`: `insert/update/delete/merge/drop/alter/truncate` (класс `WITH...DELETE`) | danger |
| DDL | `SQL_DDL_RE`: `drop/truncate/alter/create/rename/comment/grant/revoke/flashback/purge` | danger (неявный commit, откат невозможен) |
| DML | `SQL_DML_RE`: `insert/update/delete/merge/replace/upsert/call/do` | danger в канале `query`; warning в канале `execute` |
| Команды обслуживания | `SQL_MAINT_RE`: `shutdown/startup/archive log/recover/analyze/optimize/check table/repair/lock/unlock/kill/flush` | danger |
| Неизвестное первое слово | Не совпадает ни с одним списком | danger в канале `query`; warning в канале `execute` |
| Первые слова, специфичные для T-SQL | `SQLSERVER_DANGER_HEADS`: `backup/restore/dbcc/reconfigure/bulk/shutdown/sp_configure/xp_cmdshell`, **включается только для kind=sqlserver** | danger |
| Динамическое исполнение T-SQL | `EXEC/EXECUTE`, за которым следует `xp_*`/`sp_configure`/`sp_executesql` (в пределах 200 символов), `EXEC('…')`/`EXEC N'…'`/`EXEC @sql` | danger |
| T-SQL `SELECT ... INTO` | Создаёт объект; псевдоним `AS into` и `INTO @variable` разрешены | danger |
| Redis | `DANGEROUS_COMMANDS` (экспортируются адаптером) — danger; `WRITE_COMMANDS` — по каналу; `READ_COMMANDS` — none; неразбираемое или нераспознанное — fail-closed | См. слева |
| MongoDB | `DANGEROUS_OPS` (`READ_OPS`/`DANGEROUS_OPS` оба экспортируются адаптером — единый источник истины) + `drop` как запасной danger; `MONGO_WRITE_OPS` — по каналу; нераспознанное — fail-closed | См. слева |

Учтите, что `SQL_READ_HEADS` и `SQLSERVER_DANGER_HEADS` — оба `ReadonlySet`: вызывающие не могут добавлять или удалять элементы в примитивах безопасности, а изменение списка означает изменение этого кода.

`ChallengeStore`: `ttlMs` по умолчанию 5min, `sweepIntervalMs` по умолчанию 60s (`0` отключает таймер для тестов), инжектируемые часы `now` служат для тестов истечения срока; id = `c_` + hex из 12 байт; `statementHash` — SHA256 оператора; `consume(id, statement, scope)` **вызывает `delete` до проверки** (значение забирается независимо от успеха или неудачи, что предотвращает разведочные повторы), а scope `connId + projectKey` должен точно совпадать с созданным, что не даёт повторно использовать один и тот же оператор в других базах или проектах.

### Модель изоляции run_script

Два уровня: отдельный дочерний процесс + модель разрешений Node (**без fs**; Node ≥22 использует `--permission`, 20/21 используют `--experimental-permission`), а сам скрипт выполняется в **новой области vm** воркера (`vm.runInNewContext`, `vm timeout 60s`), куда инжектируются только `db.query`/`db.execute`/`console`. `vm` не является границей безопасности (конструктор `Function` позволяет выйти из неё), поэтому настоящая опора — отсутствие файловых разрешений у дочернего процесса.

| Параметр | Значение | Расположение |
| --- | --- | --- |
| Переменные окружения | Белый список из 11 элементов: `PATH/SYSTEMROOT/SYSTEMDRIVE/TEMP/TMP/COMSPEC/PATHEXT/USERPROFILE/HOME/LANG/TZ` | `ENV_ALLOWLIST`, `minimalEnv()` в `runner.ts` |
| Таймаут по умолчанию | 60s, обеспечивается **`SIGKILL` от родительского процесса** (`vm timeout` ограничивает только синхронное исполнение и не управляет асинхронной работой) | `runner.ts` `runScriptInChild` |
| Побочные эффекты таймаута | Запускает `onTimeout` → закрывает адаптер, выделенный сессии, прерывая выполняющиеся вызовы db | То же, что выше |
| Вызовы db | Возвращаются в родительский процесс по IPC, проходя полную цепочку guard/challenge/audit | `worker.cjs` |

## Матрица возможностей адаптеров

`✅` — необязательный метод реализован; `—` — не реализован (необязателен по контракту); `native` / `fallback` / `empty` — см. примечание к столбцу `searchTables`.

| kind | testConnect | query | execute | listDatabases | listSchemas | listTables | describeTable | previewRows | searchTables |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mysql | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | native |
| postgresql | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | native |
| gaussdb | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | native |
| sqlserver | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | empty |
| oracle | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | empty |
| dmdb | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | empty |
| sqlite | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | fallback |
| mongodb | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | fallback |
| redis | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ | ✅ | empty |

`searchTables` имеет три уровня: **native** (mysql — один LIKE по `information_schema`; pg/gaussdb выполняют `ILIKE` по каждой базе, причём `database` совместим с тремя формами «имя базы / `database.schema` / схема»); **fallback** (`SEARCH_FALLBACK_KINDS = mysql/mongodb/sqlite`, `listTables` по каждой базе + фильтрация в памяти — у mysql есть нативная реализация, поэтому на практике fallback используют только sqlite/mongodb); **empty** (redis `listTables` игнорирует имя базы, поэтому цикл по базам повторно возвращал бы ту же партию ключей; семантика `database` в oracle/dmdb — это владелец, поэтому межбазовый fallback пометил бы источник неверно; sqlserver отсутствует в белом списке). Белый список fallback — граница безопасности; прежде чем его расширять, убедитесь, что семантика `listTables(database)` целевого вида действительно «имя базы».

Возможность транзакций делится на три уровня:

| Форма | kind | Использование |
| --- | --- | --- |
| Объектная `tx: { begin, commit, rollback }` | mysql, postgresql, gaussdb, sqlserver | Явные три шага |
| Функциональная `tx(fn)` | oracle, dmdb | Операторы внутри `fn(exec)` идут через транзакционное подключение, а `exec` диспетчеризует по началу оператора обратно в `QueryResult`/`ExecResult` |
| Без `tx` | sqlite, redis, mongodb | Междокументные транзакции mongodb требуют replica set и выходят за рамки обязательств этого инструмента |

Семантика входных данных `query`/`execute` различается по видам; при написании адаптера не копируйте семейство SQL дословно:

| kind | Вход `query` | Вход `execute` | Параметр `database` |
| --- | --- | --- | --- |
| mysql | SQL + заполнители `?` | Как слева | Маршрутизация в другую базу через выделенный пул (пул ro при этом тоже только для чтения) |
| postgresql/gaussdb | SQL + `$1` | Как слева | Как выше, поддерживает маршрутизацию по базе |
| sqlserver | SQL + `?` (внутренне переписывается в `@p1`) | Как слева | Как выше |
| oracle/dmdb | SQL + `:name` | Как слева | Игнорируется (сценарии, где семантика `database` — это владелец, обрабатываются через `listTables`) |
| sqlite | SQL + `?` | Как слева | Игнорируется (единственная база `main`) |
| redis | **JSON-массив команд** (`["GET","key"]` или `GET key`) | Как слева | Игнорируется (`db0`) |
| mongodb | **JSON-документ BSON-команды** (`{"find":"users","filter":{}}`) | Как слева | Целевая база |

## Правила разработки адаптеров

1. Прежде чем добавлять или менять диалект, сравните с ближайшим существующим адаптером: семейство PG переиспользует `sql-shared/pg-like.ts`; семейство Oracle/DM разделяет `transfer/kinds/oralike.ts`.
2. Образец экспорта (сравните с `lib/adapters/mysql/index.ts`): `export async function createXxxAdapter(conn)` + `export const factory: AdapterFactory = (conn) => createXxxAdapter(conn)`; не обходите фабрику и не вызывайте `new` напрямую.
3. Отсутствующий пакет драйвера всегда выбрасывается через `driverMissingError` в `lib/adapters/index.ts` (уже обрабатывается единообразно внутри `getAdapter`); не придумывайте текст ошибки внутри адаптеров.
4. Идентификаторы оформляются только через `quoteIdent`/`assertIdent`; конкатенация имён таблиц или столбцов строками запрещена; на стороне запросов переиспользуйте `clampLimit`/`clampOffset` и `normalizeCell`, а для обёртки ошибок — `humanize`.
5. Общие утилиты SQL (common.ts, pg-like.ts, normalizeProjectKey) — горячие точки с высокой входящей связностью: перед изменением найдите всех вызывающих, исправляйте в одном месте внутри общей функции и никогда не латайте отдельные места вызова.
6. Ячейки единообразно `NormalizedCell` (`string | number | null`): DECIMAL/NUMERIC остаются строками ради предотвращения потери точности, даты выдаются в ISO, Lobs преобразуются в строки и помечаются как усечённые, Mongo `ObjectId`/`Decimal128`/`Long` единообразно используют `toString()`.

## Краткий справочник различий девяти баз данных

| Сценарий | Подводный камень |
| --- | --- |
| Пакетная запись | Семейство Oracle связывает заполнители `:b1..`, и общее число связанных параметров на пакет ограничено (DPI-1015), поэтому широким таблицам нужны пакеты меньше; совместимость DM полагается на сопоставление сообщений для конфликтов уникальности (ORA-00001 / `-6602`), поэтому не сравнивайте коды ошибок точно; MongoDB `bulkWrite` использует `ordered: false` и должен полностью конвертировать до записи (исключение при конвертации → не записывается ничего), без транзакций между пакетами (требуется replica set); SQLite — однописательный, поэтому записи обёрнуты в `BEGIN IMMEDIATE`; пакетные записи переноса семейства PG используют параметризованные INSERT-пакеты (без COPY) |
| Кавычки в идентификаторах | `quoteIdent(name, quote)` по умолчанию использует двойные кавычки, MySQL передаёт `` ` ``; внутри сначала выполняется `assertIdent` для предотвращения инъекций, экранирование — удвоением кавычки |
| Человекочитаемые ошибки | Оборачивайте внутри адаптеров через `humanize(label, fn)`, затем пропускайте через `toDriverError` на уровне менеджера; не выбрасывайте сырые ошибки драйвера без обёртки на уровне маршрутизации |
| GaussDB | URL поддерживают проверку доступности нескольких хостов через `normalizeUrl`+`pickHost`; переключение при сбое во время работы и IPv6 — известные потолки, не обещайте исправление |
| SQL Server | Используйте только общий стиль 2005+: метаданные — только через каталоговые представления `sys.*`; пагинация ветвится по версии (2012+ использует `OFFSET/FETCH`, 2008/2008R2 откатывается к `ROW_NUMBER`; переносы следуют тому же правилу, упорядоченные курсоры используют `SELECT TOP (n)`, а неудачная проверка версии консервативно откатывается к 0); идентификаторы — `[x]`, где `]` удваивается в `]]`; внешний заполнитель — `?`, внутренне переписываемый адаптером в `@p1`; **автосогласование версии TDS** (объявляет `7_4` фиксированно, а сервер понижает по своим возможностям: 2005→`7_2`, 2008→`7_3_A`, 2008R2→`7_3_B`, 2012+→`7_4`; требование уровня MUST по [MS-TDS](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-tds/773a62b6-ee89-4c02-9e5e-344882630aac), не понижайте его вручную); `encrypt` поддерживает `auto`/`true`/`false`/`strict`, и **новые подключения по умолчанию используют `auto`** (сначала без шифрования; только когда сервер **требует шифрование**, сообщается `EENCRYPT`/«the server requires an encrypted connection», и только тогда выполняется **одна повторная попытка** с `encrypt=true`+`trustServerCertificate=true`; один повтор, только по этой причине, и **никакого повтора, если `encrypt` задан явно**); на серверах, не требующих шифрования, `auto` эквивалентен `encrypt=false`, то есть LOGIN7 (включая учётную запись и пароль) отправляется в открытом виде, поэтому в публичном интернете или недоверенных сегментах сети следует явно указывать `encrypt=true`; `strict`=TDS 8.0, только 2022+ Force Strict Encryption; в этом режиме `trustServerCertificate` полностью не действует; параметры шифрования и сертификатов свёрнуты в интерфейсе в «Дополнительные параметры», а обычному подключению нужны только host/port/account/password; только SQL-аутентификация, без Windows integrated authentication / Azure AD; **при ошибках сертификата предпочитайте `?caCert=` для установки CA (официально рекомендовано) или `?serverName=`, и только в крайнем случае `?trustServerCertificate=true`**; ошибки версии протокола (`UNSUPPORTED_PROTOCOL`) не устраняются сменой параметров сертификата и требуют исправления на стороне сервера (2008R2 SP3 KB4057113 / 2008 SP4 KB4057114 / 2012·2014 соответствующие CU+GDR и KB3052404) или понижения до `?tlsMinVersion=TLSv1`; **в 2005 нет исправления с поддержкой TLS 1.2**; **`encrypt=false` полностью пропускает рукопожатие TLS и отправляет LOGIN7 в открытом виде** (измерено захватом пакетов с поддельным TDS-сервером, следующий пакет клиента — `0x10`; утверждение «пакет входа всегда шифруется» верно только когда сервер требует шифрование или клиент задаёт `encrypt=true`); пакетные записи переноса используют строк на оператор = `min(floor(2100 / число столбцов), 1000)`; перемещение типов: `hierarchyid`/`geometry`/`geography` → байты (целевой `VARBINARY(MAX)`, семантика UDT не сохраняется), `sql_variant` → текст (исходный тип теряется), `varchar/char(4001–8000)` → класс `NVARCHAR(MAX)`, `datetime2`/`time` на стороне чтения `CONVERT(..., 126)` для точности, decimal точен только на стороне чтения переноса через `CONVERT(nvarchar(64), col)` (не точен на стороне просмотра); **пять шлюзов ro** (белый список первого слова + несколько операторов + `SELECT ... INTO` + тело записи `WITH` + `OPENQUERY`/`OPENROWSET`/`OPENDATASOURCE` — все отклоняются); счётчик повторов `GO n` в консоли ограничен 1000 (при превышении обрезается) |

## Основы процесса переноса

- Точка входа: `POST /api/transfer/start` → `startTransferTask` в `lib/transfer.ts` → `lib/adapters/transfer/` выбирает реализацию `kinds/*` по виду источника и цели; `GET/PUT /api/transfer-config` сохраняет и восстанавливает конфигурацию переноса на проект и автоматически очищает недействительные подключения. Обоснование продукта см. в [DBeaver Task management](https://dbeaver.com/docs/dbeaver/Task-Management), [Airbyte Configuring schemas](https://docs.airbyte.com/platform/using-airbyte/configuring-schema), [AWS DMS task settings](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Tasks.CustomizingTasks.TaskSettings.html) и [Navicat Save Profiles](https://www.navicat.com/manual/pdf_manual/en/navicat_16/win_manual/navicat_en.pdf) ([official page dynamic shell/search summary confirmed]: Navicat — это сводка поиска по PDF, а не страница, разобранная постранично).
- Промежуточные типы: исходные столбцы сначала нормализуются в `MidType`/единую промежуточную модель, затем отображаются на целевые столбцы, что исключает попарное преобразование между девятью базами; [official documentation confirmed] [AWS DMS built-in data types](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Reference.DataTypes.html) и [Airbyte supported data types](https://docs.airbyte.com/platform/understanding-airbyte/supported-data-types) обе используют встроенные/общие системы типов; вывод о сложности N×N→2N — [project inference].
- Структура следует за переносом: создание таблиц на целевой стороне происходит в `createTable` из `kinds/*` (DDL семейства Oracle/DM неявно коммитится, требуя `autoCommit: true`).
- Курсор: `TransferCursor` поддерживает `keyset` и `range` (параллелизм шардов, верхняя граница всегда открытый интервал); если источник не реализует разбиение по `keyAt`, слой оркестрации откатывается к цепочке keyset.
- Контракт конверта Redis: Redis участвует в урезанной форме через фиксированную таблицу `__redis_keys` с шестью столбцами `key`/`type`/`ttl_ms`/`encoding`/`payload`/`dump`; `ttl_ms` равен 0 при отсутствии срока жизни (PTTL `-1` становится `0n`, PTTL `-2` означает, что ключ исчез в момент чтения, и ключ пропускается, а положительное значение используется как есть в миллисекундах), `encoding` — диагностическое значение кодировки в памяти из `OBJECT ENCODING` (например raw/hashtable/listpack/quicklist, не связано с сериализацией столбца `payload`), `payload` сплющивается по `type` и всегда является строкой JSON в UTF-8, а `dump` — только байты [DUMP](https://redis.io/docs/latest/commands/dump/), восстанавливаемые через [RESTORE](https://redis.io/docs/latest/commands/restore/) на однородном Redis. Сторона источника итерирует курсор [SCAN](https://redis.io/docs/latest/commands/scan/) от 0 до 0, а [TTL](https://redis.io/docs/latest/commands/ttl/)/PTTL получают оставшееся время по каждому ключу; [official documentation confirmed] [Redis data types](https://redis.io/docs/latest/develop/data-types/) утверждает, что Redis — сервер структур данных, отсюда [project inference]: Redis нельзя рассматривать как перенос таблица-в-таблицу без потерь, явно исключая группы потребителей stream, `DUMP` между версиями и логические базы `dbN`.
- Параллелизм: на уровне таблиц каждая таблица получает независимое подключение для чтения и записи; параллелизм шардов внутри таблицы зависит от `keyAt` источника; глобальный предел задач — `MAX_TRANSFER_TASKS = 8`.
- Проверка ширины строки: проверяйте число столбцов построчно перед записью (ошибка `row width mismatch`), не пропускайте её.
- История: `TransferLog` пишет `<My Documents>/DSH/transfer-log.jsonl`, читается через `GET /api/transfer-history`; очистка идёт через `/api/transfer-history/clear`.
- Связанные тесты: `tests/adapters-sql/transfer-*.test.ts` (locate/mapping/oralike/sqlite/sqlserver/stress/task) плюс случаи эквивалентности чтения и записи конверта Redis.
- Запуск переноса: получите подключения источника и цели из `/api/connections` (пароли хранятся зашифрованными, межмашинный перенос идёт через интерфейсы экспорта и импорта, не собирайте строки подключения вручную) → `POST /api/transfer/start`; перед запуском перескажите пользователю базу-источник, базу-цель, задействованные таблицы и используется ли параллелизм.
- Проверка переноса (задача завершена только когда всё проходит): ① число таблиц источника и цели совпадает; ② выборочная проверка по первичному ключу и сравнение поле за полем (следите за различиями точности, часового пояса и отображения бинарных данных); ③ через `describeTable` проверьте, согласованно ли перенесены имена и типы столбцов, допустимость null и значения по умолчанию. При неудаче сообщите детали различий (таблица, строка, поле, ожидаемое и фактическое значение), не повторяйте перенос молча.

## Планирование перед изменениями

1. Определите тип: новая функция (решите, какой слой расширять: http → manager → adapters/store) / исправление (сначала воспроизведите симптом, дайте гипотезу корневой причины и метод проверки) / рефакторинг (обязуйтесь не менять поведение, перечислите проверку эквивалентности) / связанное с переносом (дополнительно проверьте границы на стороне чтения источника и на стороне записи цели).
2. Локализуйте: если в корне репозитория есть `.codegraph/`, используйте `codegraph explore "<символ или проблема>"` плюс `node`/`callers`/`callees`/`impact` и не грепайте всё дерево; иначе локализуйте по пути модуля, а найдя символ, перечислите **всех вызывающих**.
3. Результат: корневая причина или точка изменения → список затронутых поверхностей (конкретные файлы, какие поведения меняются / какие обязательства остаются неизменными) → стратегия тестов (сначала напишите падающий воспроизводящий случай, покрывая happy path + границы/null/исключения, и назовите файл vitest для запуска) → риски и минимальный способ отката.
4. Меняйте код только после того, как план подтверждён пользователем.

## Изменения интерфейса клиента (`client/client.js`)

`client/client.js` — один большой файл, поддерживаемый вручную, с тремя словарями и тестами на уровне исходников; широкая замена JSX может пройти grep и при этом сломать отрисовку. Держитесь такого порядка:

1. **Читать точный участок до правки.** Печатать нумерованные строки через `Get-Content client/client.js -Encoding utf8` и просматривать ±15 строк вокруг цели; когда важны пробельные символы, отображать табы видимо (`-replace "`t","→"`). Для большого блока нельзя доверять якорю, найденному только через grep.
2. **Нормализовать переводы строк внутри скрипта правки.** Читать через `readFileSync(...).split('\r\n').join('\n')`; нельзя вычислять смещения по LF-копии и применять их к CRLF-буферу. То же требование LF действует для `git apply` и для полного прогона vitest (см. «Подводные камни разработки»).
3. **Использовать скрипт `.mjs` на основе индексов** в `tools/` с точными парами old/new: выбрасывать ошибку при отсутствии якоря, заменять по одной паре за раз, затем печатать `check=` — сколько старых строк или удалённых идентификаторов ещё присутствует. Для разделённой формы счётчик должен быть `0` для флагов вроде `advancedOpen`. После каждого запуска выполнять `node --check client/client.js`; ненулевой код выхода — жёсткая остановка, а не предупреждение.
4. **Починить сломанный блок по точным номерам строк.** После `SyntaxError: Unexpected token ')'` прочитать ±10 строк вокруг указанной строки, сначала проверить точную граничную строку (пять табов, за которыми идёт `)),` в случае строки проекта), вставить массив замены в `lines[start..end]`, записать `lines.join('\n')`, напечатать переписанный диапазон и `check=0`, затем снова выполнить `node --check`. При одной недостающей или лишней скобке делать точечную правку именно в этой строке, а не пересобирать весь участок.
5. **Если текстовый якорь не найден после первой перезаписи, прекратить поиск по строкам.** Участок уже изменился: перейти к замене по номерам строк с точной проверкой содержимого обеих граничных строк (шаг 4). Не угадывать отступы и не повторять тот же якорь с другим числом табов; сначала напечатать строки с видимыми табами.
6. **Заново объявить помощники, жившие внутри заменённого блока.** Перед вставкой перечислить объявления `const`/`function` внутри старого участка (значок версии/`ver`, `pencil`, `editing`, помощники подписей). Перенести их в правильную внешнюю область, переиндентировать замену и выполнить `node --check` плюс клиентские тесты — блок может скомпилироваться и всё равно выбросить `ReferenceError` при отрисовке.
7. **Обновить спецификации, закреплявшие старую разметку; не ослаблять их.** `tests/client/*.spec.ts` читают `client.js` через `readFileSync` и утверждают точную структуру исходника. Новый контракт строки проекта: значок версии появляется ровно один раз в постоянной строке и остаётся видимым в режиме правки; карандаш — настоящий переключатель (`onClick: () => setProjectEdited((x) => !x)`), а не `setProjectEdited(true)`; нажатое состояние имеет `aria-pressed` и правило `.dbt-btn.active`. Сохранять структурные счётчики и переносить их на новую раскладку вместо удаления утверждений.
8. **Держать все три словаря синхронными.** Добавлять каждый новый ключ интерфейса в `zh`, `en` и `ru`; до запуска тестов доказывать равенство числа ключей и `en == zh`, `ru == en` (проверка паритета должна печатать все три счётчика). Ключ, добавленный только в `ru`, нарушает контракт.
9. **Перегенерировать предпросмотр из реального файла.** Копировать рабочие маркеры извлечения CSS из `tools/preview-form.mjs` (`styleEl.textContent = [` … `].join(`), обновить макетную разметку до реальной структуры (постоянная строка + блок правки, один значок, нажатый карандаш), записать `.preview/project-hint.html` шириной ~520, сделать скриншот и просмотреть PNG через `read_image`. На скриншоте должны быть один значок версии, видимые элементы карандаша и обновления и блок правки под постоянной строкой.
10. **Пройти приёмку.** `npx vitest run --pool=threads tests/client`; `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` с напечатанным `tsc=$LASTEXITCODE`; затем полный набор с JSON-отчётом (`--reporter=json --outputFile=.tmp-tests.json`) при `core.autocrlf=false`, разобрать `numTotalTests/numFailedTests/numPassedTests/numPendingTests` и требовать `failed 0`.
11. **Добавить запись в changelog и пересобрать артефакты.** Видимые пользователю изменения интерфейса получают запись в `CHANGELOG.md` в разделе `### Изменения`. Если зависимости менялись, пересобрать `dist/` и затронутые `vendor/*.cjs` (см. «Сборка и релиз»); иначе скопировать обновлённый `client.js` и `dist/` в профиль DSH.
12. **Установить в профиль с доказательством и убрать мусор.** Копировать в `C:/Users/Alexander/.dsh/profiles/desktop/node_modules/dsh-db-tool-ru/...`, сравнить репозиторий и профиль по SHA-256 (`same=True`) и сообщить размер в байтах; для `dist/` сравнить относительные списки файлов через `Compare-Object` (`identical`). Удалить временные скрипты правок, файлы `.head`/`.tmp` и `.tmp-tests.json` из рабочего дерева. Коммитить по-русски (`Прочее(клиент): …` / `Новое(клиент): …`) из `.git-msg.txt`; `git diff --stat` должен содержать только файлы client/tests/preview.

## Синхронизация с upstream и перенос конфликтов

1. Переносить изменение upstream как есть через `git cherry-pick -n <upstream-sha>` (индексировать без коммита), затем просмотреть конфликты, прежде чем что-либо разрешать.
2. Разрешать конфликты `CHANGELOG.md`/`README.md` через `git checkout --ours -- CHANGELOG.md README.md` и затем `git add`; не сливать документацию вручную.
3. Проверять `client/client.js` и документацию на оставшиеся маркеры: `Select-String -Pattern '<<<<<<<|=======|>>>>>>>'` должен ничего не возвращать. Непустой результат — жёсткая остановка.
4. Выполнить `node --check client/client.js`, `tsc -p tsconfig.json --noEmit` и `npx vitest run tests/client`; обновить структурные утверждения под перенесённую раскладку (например, счётчики `dbt-conncards`/`dbt-kindchip`), а не удалять их.
5. Перед коммитом проверить `git show --stat HEAD`: скриншоты upstream из `assets/` не должны попасть в индекс. Коммитить по-русски в форме `Новое(область): описание`.

## Сборка и релиз

### Сборка: пропуск этого шага делает тесты красными как «проблемы окружения»

```bash
npm ci
npm run build      # vendor/*.cjs must be generated first
npm run typecheck
npm test
```

`npm run build` = `tsc -p tsconfig.build.json` (с выводом в `dist/`) → копирование `lib/script/worker.cjs` в `dist/script/` → `build-mongodb.mjs` → `build-sqlserver.mjs` → `build-codemirror.mjs` (esbuild, секунды, полная пересборка каждый раз, без идемпотентного пропуска, чтобы избежать «исходник обновлён, артефакт устарел»).

`vendor/` содержит сгенерированные бандлы esbuild; в этом форке они отслеживаются и поставляются, и несколько групп тестов напрямую зависят от них. `npm run build` перезаписывает отслеживаемые файлы, поэтому после изменений зависимостей или исходников коммитить пересобранные `vendor/*.cjs`. При отсутствии артефакта тесты падают как «неверный формат / отсутствующий модуль», **маскируя настоящие регрессии**:

| Артефакт | Кто от него зависит | Поведение при отсутствии |
| --- | --- | --- |
| `vendor/mongodb-driver.cjs` | `vendorOrNull()` адаптера mongodb загружает его отказоустойчиво (деградирует при отсутствии, без исключения), но `bson` внутри бандла — источник проверок `instanceof` | `ObjectId`/`Decimal128`/`Binary`/`Long`/`Timestamp` попадают в ветку простых объектов и JSON-сериализуются, а `normalizeMongoCell` вместе с восстановлением Extended JSON проваливают в сумме 5 утверждений с «неверным форматом» |
| `vendor/sqlserver-driver.cjs` | И адаптер, и `tests/adapters-sql/sqlserver*.test.ts` идут через `require('../../vendor/sqlserver-driver.cjs')` | Весь файл `sqlserver-driver-real.test.ts` не загружается; падают 3 случая `multi-instance-contract` + 1 случай `sqlserver-offline` |
| `vendor/codemirror-sql.cjs` | Клиент требует `../vendor/codemirror-sql.cjs` во время исполнения; `tests/client/console-tools.spec.ts` проверяет, что артефакт содержит подключение sqlserver | Утверждения о подключении диалектов во фронтенде падают (сам клиент деградирует до textarea, но утверждение теста красное) |

Измеренное сравнение (та же машина, тот же коммит):

| Состояние | Результат |
| --- | --- |
| Без сборки vendor | падают 6 файлов, **13 failed** / 1029 passed |
| После `npm run build` | падают 2 файла, **4 failed** / 1061 passed |
| После сборки + `core.autocrlf=false` | падает 1 файл, **1 failed** / 1064 passed (остался только случай с DNS-перехватом) |

Недостающие 10 — все ложные падения из-за отсутствующих артефактов. Учтите, что без сборки 1 случай с DNS фактически «исчезает» — файл, в котором он лежит, не загружается целиком и никогда не выполняется; так что «меньше падений» может быть худшим сигналом.

`npm pack --dry-run` запускает `prepack` → `npm run build`, поэтому может перезаписать `vendor/*.cjs` после коммита; после этого повторно проверьте `git status` и размеры бандлов.

Зачем нужны два бандла (обязательно прочитать перед изменением скриптов сборки): когда хост DSH `@deepseek-ai/dsh-app-boot` (≤ 0.1.7-rc.2) загружает плагин, он вызывает `require.resolve.paths(name)` для каждого пакета в дереве зависимостей, не проверяя возврат `null`, поэтому ядровые модули с одноимёнными пакетами (`punycode`/`buffer`/`events`/`process`/`string_decoder`) приводят к тому, что плагин целиком не загружается. После объединения в бандл эти пакеты встроены и больше не появляются в дереве производственных зависимостей. Поэтому **`mssql` может быть только devDependency**, и точно так же `mongodb`. В `build-mongodb.mjs` `bson` намеренно вынесен во внешние: чтобы сохранить тот же экземпляр модуля, что и у `require('bson')` во время исполнения (совместимость `instanceof`); в `build-sqlserver.mjs` `@azure/*` **не должен** быть внешним (`tedious/lib/connection.js` имеет статический require в начале, и отсутствующий модуль — это прямой `MODULE_NOT_FOUND`).

### Релиз: три номера версии должны совпадать

```bash
# change version: synchronize three places
#   package.json                                   "version"
#   package-lock.json                              "version"
#   package-lock.json  packages[""].version
npm ci          # a mismatch fails directly with EUSAGE, and CI breaks at the first step
```

Механизм `publish.yml`: пуш в `master` → сравнение версии из `package.json` с `npm view dsh-db-tool version` → **если они идентичны, пропустить целиком**, и только при различии выполняется `npm install` → `npm run build` → `npm test` → `npm publish --provenance` → автоматическая простановка тега `v<version>` (простановка пропускается, если тег с тем же именем уже существует на удалённом репозитории). Так что «выпустить релиз» означает изменить номер версии + влить в `master`, без ручной публикации.

Публикуемое содержимое определяется белым списком `files` в `package.json`: `dist`, `client`, `skills`, `patches`, `scripts`, **три артефакта vendor, перечисленных по одному**, `cordis.patch.yml`, плюс `LICENSE`/`README.md`/`README_EN.md`/`CHANGELOG.md`. `prepack` автоматически запускает `npm run build`; проверять публикуемое содержимое локально так:

```bash
npm pack --dry-run
```

### Установка в профиль DSH

Сначала собрать (`npm run build` или `tsc -p tsconfig.build.json`, скопировать `lib/script/worker.cjs` в `dist/script/`, выполнить `scripts/build-*.mjs`), затем скопировать `client/client.js`, `dist/` и изменённые `vendor/*.cjs` в `C:/Users/Alexander/.dsh/profiles/desktop/node_modules/dsh-db-tool-ru/`. Доказывать идентичность, а не просто сообщать «скопировано»:

- SHA-256 `client.js` в репозитории и профиле через `Get-FileHash` — сообщить `same=True` и размер в байтах.
- `Compare-Object` по относительным спискам файлов для `dist/` — нет пропущенных или лишних файлов (`identical`).
- Дымовой тест динамическим `import('file:///C:/Users/Alexander/.dsh/profiles/desktop/node_modules/dsh-db-tool-ru/dist/store/index.js')` (и модулем менеджера) с чтением списка подключений; успешная сборка сама по себе не доказывает работоспособность плагина.
- `git diff --stat -- package.json package-lock.json` после этого должен быть пустым.

### Версия Node

`engines.node` — `>=22`, матрица CI — `[22, 24]`. **Node 20 не может это запустить**: `tedious` 20.x и его транзитивные зависимости `@azure/*` требуют `>=22` в engines, а под Node 20 подключение сообщает `Promise.withResolvers is not a function` — более того, эта TypeError **перекрывает настоящую ошибку TLS/сети**, уводя диагностику в совершенно неверном направлении. Не пытайтесь обеспечить совместимость с 20.

### Патчи хотфиксов хоста

`patches/` исправляет дефект возврата null в `resolve.paths` у `dsh-app-boot`, в двух однотипных местах: `routeScoped()` и `nativePackageDir()`. `scripts/hotfix-core.mjs` содержит как встроенные блоки замены, так и таблицу выбора файла патча:

| Версия хоста | Файл патча |
| --- | --- |
| `0.1.7-rc.2` | `dsh-app-boot-route-scoped-hotfix.patch` |
| `0.2.0-rc.1` | `...-0.2.0-rc.1.patch` |
| `0.2.0-rc.2` | `...-0.2.0-rc.2.patch` |
| `0.2.1-rc.3` | `...-0.2.1-rc.3.patch` |

Опорные строки всех четырёх версий **побайтово идентичны**, различаются только общие смещения номеров строк (у npd и routeScoped смещения разные), поэтому путь встроенной замены не зависит от версии; только путь `git apply` требует файла, выбранного по версии. При изменении патча обновляйте три места синхронно: заголовок hunk в `.patch`, `ORIGINAL_LINE`/`ORIGINAL_NPD_BLOCK`/`PATCH_BY_VERSION` в `hotfix-core.mjs` и соответствующий контрактный блок в `tests/scripts/hotfix.spec.ts`. Версии вне списка по умолчанию дают код выхода 2, а `--force` позволяет это обойти. Использование:

```bash
npm run patch:dsh          # Windows (PowerShell)
npm run patch:dsh:sh       # bash
node scripts/hotfix-core.mjs --dry-run   # only show what would change
```

## Поддержка зависимостей и Dependabot

### Группировка обновлений

1. Прочитать текущий `.github/dependabot.yml` вместе с комментарием о разделе `ignore`; править только блок `groups`, существующую группу `stryker` не трогать.
2. Добавить `dev-minor-patch` (`patterns: ["*"]`, `dependency-type: "development"`, `update-types: [minor, patch]`) и `runtime-minor-patch` (`patterns: ["*"]`, производственная область, покрывающая `dependencies`/`optionalDependencies`, `update-types: [minor, patch]`).
3. Проверить YAML до коммита пакетом `yaml` из профиля DSH: разобрать файл, напечатать `updates.length` и имена групп. Не коммитить конфигурацию, которая не была разобрана.
4. Коммитить по-русски (`Прочее(зависимости): группировка обновлений Dependabot по minor/patch`), запушить и проверить `HEAD == origin/master` и чистый `git status -sb`.
5. Проверять фактический workflow `npm_and_yarn in /` через `gh api "repos/<owner>/<repo>/actions/runs?per_page=5"`, а не только CI; печатать `name`, `head_sha`, `status`, `conclusion` и фиксировать вывод. Надёжно читать прогоны через `$j = gh api ... | Out-String | ConvertFrom-Json` с последующим циклом; форматирование JSON в том же конвейере — нет.

### Неудачный прогон `npm_and_yarn` из-за override

1. Найти упавший прогон и прочитать его лог: `gh run view <run-id> --log` с фильтром по `Ignored versions`. Эта строка называет зависимость и версии, которые Dependabot отказался использовать.
2. Сравнить эти версии с `overrides` в `package.json`. Override, фиксирующий пакет ниже диапазона, разрешённого родителем, блокирует всё обновление, даже когда сама зависимость в порядке.
3. Подтвердить диагноз через `npm view <parent>@<version> dependencies.<dep>` (разрешённый диапазон), `npm view <dep> version` (текущая последняя) и `npm audit --omit=optional --json` (ожидается 0 уязвимостей).
4. Удалить override **инструментом edit после чтения точного участка** (`read` с `offset`/`limit`). Не использовать одноразовый `.mjs`, предполагающий табы, — в `package.json` пробелы, поэтому он падает с `override line not found`, — и не применять inline `node -e` с вложенными кавычками, которые PowerShell искажает.
5. Выполнить `npm install --no-audit --no-fund` (локальный `npm_config_cache` допустим), затем проверить `npm ls <dep>`, запись в `package-lock.json`, обычный `require('<dep>')`, целевой vitest и `tsc --noEmit` с `tsc=$LASTEXITCODE`.
6. Коммитить по-русски (`Прочее(зависимости): убрать избыточный override <dep>, он блокировал Dependabot`), запушить, запросить новый прогон PR через `gh pr comment <n> --body "@dependabot recreate"`, подождать и подтвердить, что новый прогон `npm_and_yarn` — `success`, а `gh pr checks <n>` зелёный.

### Слияние открытых PR Dependabot

1. Проверять каждый PR **одним `--jq` на вызов `gh api`**: `gh api repos/<owner>/<repo>/pulls/<n> --jq '.mergeable'`. Не склеивать несколько флагов `--jq`/`--json` или inline-форматирование PowerShell в одном конвейере; это даёт `unknown argument` или `#System.Object[]` вместо JSON.
2. Перед слиянием просмотреть diff фактически обновлённых пакетов (`gh pr diff <n>` с фильтром по именам пакетов) и проверки (`gh pr checks <n>`).
3. Сливать через `gh pr merge <n> --squash --delete-branch`, затем подтвердить `.merged=true` через `gh api`. Если слияние сообщает `Pull Request is not mergeable`, прочитать `gh pr view <n> --json state,mergedAt,mergeCommit`: PR в состоянии `CLOSED` уже был пересоздан или закрыт — перечислить открытые PR и идти дальше, не повторять попытку для мёртвого.
4. После слияния: `git fetch origin master`, `git merge --ff-only origin/master`, `npm ci`, проверить установленные версии через `npm ls`, затем пересобрать все затронутые vendor-бандлы (`node scripts/build-sqlserver.mjs`, `build-codemirror.mjs`, `build-mongodb.mjs`) и закоммитить только `vendor/*.cjs` по-русски.
5. Для конфликтующего PR: либо запросить `@dependabot rebase`, либо применить обновление вручную (`npm install --save-dev <pkg>@<ver>` для devDependencies, `npm install --save-optional <pkg>@<ver>` для optionalDependencies), привести `package-lock.json` в соответствие, закрыть PR с пояснительным комментарием, пересобрать затронутый vendor-бандл, прогнать тесты адаптеров и переноса вместе с полным набором и добавить отдельную запись в `CHANGELOG.md`.

## Подводные камни разработки

### Переводы строк должны быть LF (иначе 3 контрактных случая гарантированно красные)

`.gitattributes` принудительно задаёт `* text=auto eol=lf`. Причина: `tests/scripts/hotfix.spec.ts` сравнивает строки `+` из `patches/*.patch` со встроенным блоком `scripts/hotfix-core.mjs` **побайтово** и требует, чтобы результат `git apply` был побайтово идентичен результату встроенной замены. При умолчании Windows `core.autocrlf=true` `git apply` выдаёт CRLF, а встроенный блок — LF → три случая `patch applies cleanly to the pristine upstream ... via git apply` гарантированно красные (`gitApplyContract` в `hotfix.spec.ts`, около строки 383). Сами файлы патчей тоже должны быть LF, иначе их применение на Linux/CI привнесёт CR в целевой файл. То же правило защищает правки `client.js` по индексам: нормализовать к LF до вычисления смещений.

Локальная проверка и временный обход:

```bash
git config --get core.autocrlf                       # true means you are in the trap
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.autocrlf \
  GIT_CONFIG_VALUE_0=false npx vitest run tests/scripts/hotfix.spec.ts
# measured: autocrlf=true → 3 red; the command above → 32 all pass
```

Правильное исправление — перевыполнить checkout согласно `.gitattributes`, а не обходить его переменными окружения надолго.

### Раскладка pnpm ≠ плоская раскладка npm в CI

В этом репозитории используется npm (`package-lock.json`, `pnpm-lock.yaml` в .gitignore). Если локальный `node_modules` установлен через pnpm, строгая изоляция делает транзитивные пакеты, которые **тесты `require` напрямую, но которые не объявлены прямыми зависимостями**, неразрешимыми на верхнем уровне. Три известных случая: `tedious`, `pg-connection-string`, `semver` (`semver` уже есть в devDependencies, но старая установка pnpm могла его ещё не слинковать).

```bash
node -e "for (const p of ['tedious','pg-connection-string','semver']) { try { require.resolve(p); console.log(p,'OK') } catch { console.log(p,'MISSING') } }"
```

Если проверка сообщает `MISSING`, перед выводами переустановите в раскладке npm; такие падения не воспроизводятся в CI, **не меняйте код из-за них**.

### Локальный перехват DNS

Случай «сбой разрешения имени хоста» (около строки 612) в `tests/adapters-sql/sqlserver-driver-real.test.ts` подключается к `no-such-host.invalid` и ожидает `ENOTFOUND`. Если локальная машина перехватывает `.invalid` на реальный IP (измерено: разрешается в `198.18.0.x` и реально подключается), этот случай гарантированно красный, тогда как CI в норме. Как определить:

```bash
node -e "require('node:dns').lookup('host.invalid',(e,a)=>console.log(e?e.code:a))"
# returns an IP = hijacked; returns ENOTFOUND = environment normal
```

### Совет при недоступном драйвере должен соответствовать причине

Отсутствующий именованный экспорт локального модуля (например, `escapeLikePattern` из `lib/adapters/sql-shared/common.ts`) — это не отсутствующий npm-пакет. Строить сообщение по фактической ошибке: только при `ERR_MODULE_NOT_FOUND` можно говорить «Установить или собрать и повторить: npm install <pkg>»; при `SyntaxError: The requested module ... does not provide an export named ...` и других сбоях импорта сообщать, что нужно пересобрать или переустановить плагин и перезапустить DSH. Прежде чем трогать зависимости, убедиться, что `package.json`/`package-lock.json` не изменены, и сравнить экспорты `dist/` репозитория и `dist/` профиля; динамически импортировать путь профиля через `file:///`, чтобы доказать загрузку. Покрыть обе ветви сообщения тестом и прогнать typecheck.

### Кавычки в PowerShell и JSON в `gh`

Нетривиальную работу на Node выполнять в файле `.mjs`, а не в `node -e` с вложенными кавычками: PowerShell снимает кавычки, и скрипт падает, ничего не сделав. Для `gh` присваивать вывод переменной и преобразовывать один раз (`$j = gh api ... | Out-String | ConvertFrom-Json`), затем перебирать `$j.workflow_runs` или `$j`; не передавать `gh --json` в inline-форматирование `-f` в том же конвейере.

## Дисциплина проверки

- При исправлении ошибки сначала напишите падающий воспроизводящий тест, затем найдите корневую причину и исправьте её в одном месте внутри общей функции; попутный рефакторинг несвязанного кода запрещён.
- Запускайте только относящиеся к делу тесты: `npx vitest run tests/adapters-sql/<relevant>.test.ts`; при изменении HTTP-маршрутов дополнительно `tests/http/api.spec.ts`, при изменении guard — `tests/guard/classify.spec.ts` + `challenge.spec.ts`, при изменении store — `tests/store/<relevant>.spec.ts`, при изменении фронтенда дополнительно `npx vitest run tests/client`. Только после зелёного целевого набора запускать полный набор.
- Полный базовый прогон (после `npm run build`, локально Windows): **1707 случаев, 1670 passed / 0 failed / 37 skipped** (измерено 2026-11-26 с `--reporter=json --outputFile=.tmp-tests.json` при `core.autocrlf=false`); клиентский набор — 21 файл / 341 случай. Исторически появлялись 4 известных падения = 3 из-за переводов строк (`.gitattributes` не действует; добавление `core.autocrlf=false` делает их все зелёными) + 1 перехват DNS (`host.invalid` разрешается в `198.18.0.x`); последнее может пройти само по мере изменения локального состояния DNS, **это не исправление кода, и нельзя выдавать это за исчезновение регрессии**; проверять через `node -e "require('node:dns').lookup('host.invalid',(e,a)=>console.log(e?e.code:a))"`, возврат IP означает перехват, а возврат `ENOTFOUND` — норму. Приёмка идёт по «сравнению набора падений», а не по абсолютным числам.
- Приёмка интерфейса: `node --check client/client.js`, `npx vitest run tests/client`, `tsc -p tsconfig.json --noEmit`, затем полный JSON-отчёт. Прикладывать скриншот предпросмотра и сравнение SHA-256 с профилем; зелёная спецификация на уровне исходников ещё не визуальное доказательство.
- Мутационное тестирование: `npx stryker run`, покрывает только `lib/index.ts` и `lib/http/index.ts`; выжившие мутанты требуют более сильных случаев. Добавленные маршруты `GET/PUT /api/transfer-config` находятся внутри области мутирования `lib/http/index.ts` и требуют контрактных утверждений маршрутов; новые стороны чтения и записи store/Redis находятся вне области мутирования stryker и требуют ручных эквивалентных мутаций (например, удаления полей сохранения и восстановления, условия завершения курсора, границ TTL, ветви DUMP/RESTORE), чтобы проверить действенность случаев.
- Исходные комментарии в `client/client.js` остаются как в upstream (китайские); сообщения коммитов в этом форке — русские в формате `Тип(область): описание` (`Новое`/`Исправление`/`Документация`/`Рефакторинг`/`Тесты`/`Производительность`/`Прочее`), например `Прочее(зависимости): …` или `Новое(клиент): …`.
- Окружение Windows: запуск npm без оболочки требует `npm.cmd`.

## Ссылки, вставленные из панели «Данные» (@database: / @db: / @col: / @row:)

Сообщение пользователя может содержать ссылку, вставленную из панели «Данные»: `@database:<conn_id>/<database>`,
`@db:<conn_id>/<database>[/<schema>]/<table>`, `@col:<conn_id>/<database>[/<schema>]/<table>/<column>`
или `@row:<conn_id>/<database>[/<schema>]/<table>/<условие по ключу>`.

- **Это не пути к файлам**: таких файлов не существует — не открывайте их инструментами чтения файлов и не пересказывайте токен как обычный текст.
- **Как разбирать сегменты**: у `@database:` 1-й сегмент — `conn_id`, 2-й — `database`; чтобы узнать структуру базы, вызовите `schema` без `table` (вернёт базы или схемы). У `@db:` 1-й сегмент — `conn_id`; если есть 3-й сегмент (схема), передайте `database` как `"<база>.<схема>"`, иначе — 2-й сегмент; последний сегмент — имя таблицы. У `@col:` найдите таблицу по правилам `@db:` и считайте последний сегмент именем столбца.
- **URL-экранирование**: `%XX` внутри сегмента (закодированные пробел или `/`) нужно декодировать до передачи параметром.
- **Читайте актуальные данные**: ссылка — только указатель, а не готовая структура или строки; если структура неясна, вызовите `schema`, а значения получите через `query` (SELECT нужного столбца) или `preview`.
- Права и подтверждения не меняются: ссылка не обходит проектную авторизацию ro/rw и процедуру подтверждения опасных операций.
- **`@row:` указывает на одну строку**: последний сегмент — условие по первичному ключу (`col=value`, несколько условий через `&`). Найдите таблицу по правилам `@db:` и прочитайте строку через `query`: постройте `WHERE <col> = ?` для каждого условия и передайте значения привязанными параметрами. Ссылка `@row:` — это локатор строки, которая была открыта, а не снимок её значений: строка могла измениться или быть удалена.
- Токены `@row:` приходят вместе с остальными ссылками (`@database:`, `@db:`, `@col:`) и перечислены так же, как в строке выше.
