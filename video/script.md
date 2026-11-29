# Terminalvas — brag-ролик: сценарий

**Площадка:** Twitter/X · **Формат:** 1600×900 (16:9), без звука, титры вшиты в кадр · **Язык/тон:** English, calm brag
**Хронометраж:** ~42 с в записи (цель ~30 с; как ужать до ~33 с — внизу).
Принцип: статус «с одного взгляда», никакой мишуры, только то, что есть в README. Хук — в первые 3 секунды.

| Время | Сцена | Титры (на экране) | Что показываем |
|---|---|---|---|
| 0.0–2.5 | Заставка | **Terminalvas** / *An infinite canvas of real terminals for coding agents* | Затемнённая доска за заголовком |
| 2.5–8.2 | 1. Много агентов | **Four agents. One canvas.** / *Claude Code, Codex, Gemini CLI — or a plain shell* | Четыре терминала запускаются один за другим, у каждого мини-маскот «работает» |
| 8.2–11.3 | 2. Статус | **Who works. Who needs you. Who's done.** / *Every status at a glance* | Один маскот зовёт (!), у другого зелёная рамка и *New result*, счётчики на вкладке и в топбаре |
| 11.3–15.6 | 3. Notch island | **Answer from the notch.** / *Allow, Deny or Reply — without leaving what you're doing* | Из выемки выпадает «Needs you · Migrate payments», курсор жмёт **Allow** |
| 15.6–19.2 | 4. Тесты | **Green tests? It cheers.** / *Red ones — it looks sad* | Зелёный прогон тестов → маскот радуется, конфетти |
| 19.2–25.9 | 5. Превью | **Dev server? Preview it right there.** / *The live page opens next to the terminal* | В терминале адрес dev-сервера → **▶ Preview** → живая страница рядом |
| 25.9–37.8 | 6. Tasks | **Describe a task.** / *Claude plans the team: who, which model, in what order* → **A group of agents, left to right.** / *Each one starts when the one before it reports done* | Новая доска, ⌘⇧A: печатаем задачу, Claude (Sonnet) предлагает Scout → Builder → Reviewer, Start 3 agents, группа слева направо |
| 37.8–40.4 | Финал | **Terminalvas** / *One canvas for all your agents* | Затемнение, имя продукта |

## Честно про съёмку
- Агенты в кадре **разыграны**: терминалы печатают заготовленный лог, а статусы приходят теми же хуками, что шлёт настоящий Claude Code (`SessionStart`, `Notification`, `Stop`, `PostToolUse`). Само приложение — настоящее, настоящий ввод Claude в кадр не попадает.
- План Tasks в записи — заготовка (поддельный `claude` отдаёт готовый JSON); в реальной жизни план строит Claude. Не выдавайте заготовку за живую генерацию в тексте поста.
- Лимиты (5h/Week), голос, иконка в Dock в ролик не вошли: на записи они не видны или требуют живого Claude.

## Текст поста (черновик)
> Four agents, one canvas. Terminalvas is an infinite canvas of real terminals for Claude Code, Codex and Gemini CLI — see who works, who needs you and who's done at a glance, and answer from the notch.

## Как ужать до ~33 с
Сцена 6: вместо двух титров оставить один и обрезать последние ~3 с группы; сцена 5: убрать 1.5 с ожидания загрузки превью. Делается `-ss/-to` в ffmpeg (см. README.md).
