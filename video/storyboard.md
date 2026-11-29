# Terminalvas — раскадровка

Скриншоты для сверки лежат в `video/out/shots/` после запуска `record.mjs`. Время — от начала смонтированного ролика (первые 3.4 с подготовки обрезаются).

| # | Время | Кадр / что на экране | Действие | Хук-заголовок | Файл-сверка |
|---|---|---|---|---|---|
| 0 | 0.0–2.5 | Тёмная доска, затемнение 72 %, по центру крупно название | Плавное появление титра | *Terminalvas* | — |
| 1 | 2.5–8.2 | Сетка 2×2 из терминалов, сверху на каждом краб-маскот | Терминалы по очереди запускают агента (`✳ Fix login bug` и т. д.), маскоты переходят в «работает» | *Four agents. One canvas.* | `01-agents-working.jpg` |
| 2 | 8.2–11.3 | Та же сетка | Правый верхний маскот с «!», левый нижний с ✓ и зелёная рамка *New result*; на вкладке и в топбаре жёлтый/зелёный счётчик | *Who works. Who needs you. Who's done.* | `02-status-glance.jpg` |
| 3 | 11.3–15.6 | Сверху по центру чёрный остров от выемки | Остров сам открывается: *Needs you · Migrate payments*, кнопки Allow / Deny / Open; Playwright жмёт **Allow** (в записи — через клик в окне острова) | *Answer from the notch.* | `03-notch-permission.png`, `03-after-allow.jpg` |
| 4 | 15.6–19.2 | Терминал первого агента в фокусе | Хук `PostToolUse` с «23 passed» → маскот ликует, конфетти | *Green tests? It cheers.* | `04-green-tests.jpg` |
| 5 | 19.2–25.9 | Пятый терминал с `Local: http://127.0.0.1:…` и чипом **▶ Preview** | Клик по чипу → рядом узел с живой страницей «Checkout»; zoom-fit. **Эта сцена — стоп-кадр** (см. ниже) | *Dev server? Preview it right there.* | `07-preview.jpg` |
| 6а | 25.9–31 | Пустая новая вкладка Workspace 2, поверх панель *New task* | Печатается «Add a dark mode to the shop» → Claude предлагает план: Scout (haiku, read-only) → Builder (opus, edits files) → Reviewer (sonnet, read-only) | *Describe a task.* | `05-task-plan.jpg` |
| 6б | 31–37.8 | Группа «Dark mode», 0 of 3 done · 1 working | Start 3 agents → три терминала слева направо; Scout работает, остальные «Starts when … is done» | *A group of agents, left to right.* | `06-task-board.jpg` |
| 7 | 37.8–40.4 | Затемнённая доска | Финальный титр | *One canvas for all your agents* | — |

## Технические заметки
- Кадры снимает главный процесс Electron (`webContents.capturePage`, 15 fps) для двух окон: доски и острова (PNG с альфой). Playwright `recordVideo` в Electron на этой сборке не заработал — страницы приходили с пустым URL.
- `capturePage` не рисует `<webview>`, поэтому сцена 5 снята Playwright-скриншотом и держится стоп-кадром ~4 с (сам момент появления превью в движении не виден).
- Титры — DOM-оверлей, который скрипт добавляет в страницу во время записи; в `src/` ничего не менялось.
