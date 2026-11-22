# KROFN Launcher

Простой Windows-лаунчер Minecraft Java Edition для своих: ввёл ник → выбрал сборку → **Играть**.
Лаунчер сам ставит нужную Java (официальные runtimes Mojang), сам ставит Minecraft и Fabric/Forge
(точные версии), скачивает только изменённые файлы сборки с проверкой SHA-512 и запускает игру
в изолированной папке сборки.

Для 3–15 друзей, Windows 10/11. Без серверов, аккаунтов и магазина.

---

## Для игроков

1. Установите `KROFN-Launcher-<версия>.exe` (или возьмите portable-версию).
2. Введите ник (3–16 символов: латиница, цифры, `_`).
3. Выберите сборку и нажмите **Играть**.

Первый запуск скачивает Java и Minecraft (несколько сотен МБ, это один раз).
Дальше при каждом запуске лаунчер проверяет сборку и докачивает только изменённые файлы.

Сохранения, скриншоты, `options.txt` и `servers.dat` лаунчер **не трогает никогда**.
Лишние моды, которых нет в сборке, перемещаются в `instances/<сборка>/game/.launcher/disabled/`
(не удаляются). Кнопка **Проверить и восстановить** (⚙) заново сверяет все файлы.

Профиль — локальный (offline-mode). Это НЕ аккаунт Microsoft: играбельно на серверах
с `online-mode=false`, на официальных серверах не сработает. Один и тот же ник всегда
даёт один и тот же UUID (совместимо с офлайн-серверами), но ник можно подделать —
не выдавайте права по нику.

### Где лежат файлы

```
%LOCALAPPDATA%\KrofnLauncher\
  settings.json            # ник, сборка, память
  catalog-cache.json       # кэш каталога (работает без интернета)
  instances\<pack>\game\   # изолированная папка сборки: mods/, config/, saves/, ...
  minecraft\               # общие версии/библиотеки/ассеты Minecraft
  java\                    # управляемые Java runtime'ы Mojang
  cache\                   # проверенные (SHA-512) загрузки
  logs\                    # логи лаунчера
```

## Для автора сборок

Нужен один раз: [gh CLI](https://cli.github.com/) (`gh auth login`) и Node.js ≥ 20.

### 1. Создайте репозиторий сборок

Например `KROFN/krofn-packs`. В корне — `catalog.json` (шаблон: `examples/catalog.example.json`).

### 2. Подготовьте папку сборки

```text
winter-cozy/
  mods/*.jar            # только .jar в корне mods/
  config/**             # ставится как seed-if-missing (не перетирает ваши правки у игроков)
  resourcepacks/**
  shaderpacks/**
```

`saves/`, `options.txt`, `servers.dat`, скриншоты — не нужны, они не управляются.

### 3. Опубликуйте

```bash
# сухой прогон:
node pack-cli/pack-cli.mjs publish --id winter-cozy --dir ./winter-cozy \
     --version 1.0.0 --repo KROFN/krofn-packs \
     --minecraft 1.21.1 --loader fabric:0.16.9 --java 21 --ram 4096

# реальная публикация (создаёт Release, заливает assets + манифест):
node pack-cli/pack-cli.mjs publish --id winter-cozy --dir ./winter-cozy \
     --version 1.0.0 --repo KROFN/krofn-packs \
     --minecraft 1.21.1 --loader fabric:0.16.9 --java 21 --ram 4096 --execute
```

CLI напечатает готовую JSON-запись для `catalog.json` — добавьте её и закоммитьте.

Версии загрузчиков — **только точные** (`fabric:0.16.9`, `forge:47.2.0`), `latest` запрещён.
Java major: 21 для MC ≥ 1.20.5, 17 для 1.18–1.20.4, 8 для 1.16.5 и старше.

### 4. Обновление сборки

Измените файлы, поднимите `--version`, повторите publish. CLI зальёт **только новые/изменённые
файлы** (неизменённые остались в старом релизе — игроки скачают только diff). Если мод исчез
из сборки — у игроков он автоматически уедет в `.launcher/disabled/`.

## Сборка из исходников

```bash
npm install
npm run typecheck     # tsc strict: main + renderer
npm test              # 73 unit/integration теста (vitest)
npm run dist          # Windows NSIS + portable .exe в dist/
```

### Реальный smoke-тест (качает ~600 МБ, открывает окно игры)

```bash
npx esbuild scripts/smoke-entry.ts --bundle --platform=node --format=cjs "--external:@xmcl/*" \
     --external:electron --outfile=scripts/smoke-bundle.cjs
node scripts/smoke.mjs --root "%TEMP%\krofn-smoke"            # полный: Java+MC+запуск
node scripts/smoke.mjs --root "%TEMP%\krofn-smoke" --no-launch # только установка
```

## Что проверено автоматическими тестами

- path-jail: traversal, абсолютные/UNC/дисковые пути, NUL-байты, дубликаты путей;
- манифест v2: скоупы, защищённые пути, SHA-512/размер/https, дубликаты, запрет `latest`;
- планировщик: установка/замена/seed-if-missing/карантин модов/нетронутые save-файлы;
- движок синка (на mock-загрузчике, в реальных временных папках): первая установка,
  обновление (только изменённые файлы + карантин + бэкапы), откат при сбое,
  обрыв сети с ретраями, повреждённая загрузка (SHA mismatch) без порчи игры, идемпотентность;
- каталог: https-only, валидация, fallback на кэш;
- настройки/профиль: ник, стабильный offline UUID;
- pack-cli: генерация манифеста, проходящего валидатор лаунчера.

## Что проверено в реальной среде (smoke)

См. `scripts/smoke.mjs` — на реальной Windows-машине с интернетом: загрузка официальной
Java 21 Mojang, установка Minecraft 1.21.1 + Fabric 0.16.9, реальная https-загрузка файла
сборки с проверкой SHA-512 и запуск настоящего процесса игры (окно `minecraft-window-ready`).
Результаты текущего прогона — в разделе «Реальный запуск» ниже.

## Архитектура (кратко)

- **Electron main** (`src/main`): orchestrator — сценарий «Играть» (§6 ARCHITECTURE.md),
  каталог + кэш, манифест v2, движок синка, XMCL-движок (Java/MC/запуск), IPC.
- **Preload**: contextBridge-мост `window.krofn`, sandbox: true, nodeIntegration: false.
- **Renderer**: React, минимум UI: ник → сборка → Играть → прогресс/ошибки.
- **Безопасность**: все пути через path-jail + realpath-проверки; загрузки только https
  с SHA-512+размером и атомарным переименованием; транзакционный журнал
  (`.launcher/transactions/`), бэкапы до замены (`.launcher/backups/`), best-effort
  откат при сбое; `saves/` и `options.txt` вне доступа планировщика.

Отличия от исходной ARCHITECTURE.md (допустимые, задокументированные):
- `state.json` лежит внутри `game/`, а `.launcher/` — внутри `game/` (см. §4
  «папки/конвенции уточнить»): так всё дерево инстанса защищено одним path-jail.
- Манифест — **v2 adapter** PackGuard v1 (§5): поля `url`+`policy` вместо
  `source{type,url}`+`required`, скоупы расширены, добавлены `javaMajor`/`recommendedRamMb`.
- `@xmcl/installer` закреплён на **5.4.0** (классический документированный API);
  у v6 на npm сломан `@xmcl/unzip@2.2.0` и сменился API. `@xmcl/core` 2.13.0,
  `@xmcl/user` 4.4.2. Подробнее — `THIRD_PARTY.md`.

## Известные ограничения MVP

- Автообновление самого .exe отсутствует (по negative scope).
- Microsoft/OAuth не поддерживается (offline-mode only).
- Forge устанавливается через официальные инсталляторы XMCL и проверен
  на pinned 47.2.0/1.20.1 в тестах манифеста; реальный прогон Forge — см. smoke/вручную.
- Отмена загрузок работает в фазе синка; установка XMCL-фаз не прерывается.
