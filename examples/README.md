# Пример репозитория сборок (krofn-packs)

Репозиторий, который хранит `catalog.json` и GitHub Releases с файлами сборок.
Лаунчер по умолчанию читает:

```
https://raw.githubusercontent.com/KROFN/krofn-packs/main/catalog.json
```

## Структура

```text
krofn-packs/
  catalog.json          # список сборок (schemaVersion 1)
  README.md
```

Каждая сборка публикуется как **GitHub Release** с тегом `<packId>-v<версия>`:

- файлы сборки — assets с именами, где `/` заменён на `__`
  (например `mods__sodium.jar`, `config__main.toml`);
- манифест — asset `<packId>-manifest-v<версия>.json`.

URL манифеста в каталоге — immutable (версионированный тег релиза).

## Как опубликовать первую сборку (Fabric 1.21.1)

На машине автора сборок (нужен `gh auth login`, у игроков токенов нет):

```bash
# 1. Подготовьте папку сборки:
#    mods/*.jar (только корень), config/**, resourcepacks/**, shaderpacks/**
# 2. Сухой прогон публикации:
node pack-cli/pack-cli.mjs publish --id winter-cozy --dir ./winter-cozy \
     --version 1.0.0 --repo KROFN/krofn-packs \
     --minecraft 1.21.1 --loader fabric:0.16.9 --java 21 --ram 4096
# 3. Реальная публикация:
node pack-cli/pack-cli.mjs publish --id winter-cozy --dir ./winter-cozy \
     --version 1.0.0 --repo KROFN/krofn-packs \
     --minecraft 1.21.1 --loader fabric:0.16.9 --java 21 --ram 4096 --execute
# 4. Добавьте вывод "Запись для catalog.json" в catalog.json репозитория и закоммитьте.
```

Версии loader должны быть **точными** (`fabric:0.16.9`, `forge:47.2.0`) —
`latest` запрещён. `--java` — требуемый major Java (21 для MC ≥ 1.20.5,
17 для MC 1.20.1 и старше 1.17).

## Пример манифеста

Смотрите `examples/packs/winter-cozy/manifest.example.json` — он сгенерирован
CLI и валиден по схеме v2. URL в примере указывают на релиз-плейсхолдер.
