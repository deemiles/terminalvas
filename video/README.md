# video/ — brag-ролик Terminalvas

```sh
npx electron-vite build      # или npm run build, если собран out/
node video/record.mjs        # ~50 с: пишет кадры, скриншоты, timeline.json в video/out/
video/build.sh               # → video/out/terminalvas-brag.mp4 (1600×900, 15 fps, без звука)
```

Запись идёт во временных `userData` и `CLAUDE_CONFIG_DIR`; реальный `~/.claude` не трогается. Во время записи окно Terminalvas
должно оставаться на экране, мышью лучше не пользоваться. Тексты и тайминги — `script.md`, кадры — `storyboard.md`.
Правка титров/пауз — в `record.mjs` (функция `caption(...)` и `sleep(...)` в каждой сцене); моменты сцен пишутся в `out/timeline.json`.

## Монтаж
- Коротко до ~33 с: `ffmpeg -i out/terminalvas-brag.mp4 -ss 0 -to 33 -c copy short.mp4` или вырезать середину сцены 6 в любом редакторе.
- Для X лучше 30 fps: `ffmpeg -i out/terminalvas-brag.mp4 -vf "minterpolate=fps=30:mi_mode=blend" -crf 18 x.mp4`; ограничение X — 140 с и 512 МБ, файл ~несколько МБ.
- Музыку (если понадобится): `ffmpeg -i video.mp4 -i track.mp3 -shortest -c:v copy -c:a aac out.mp4`.
- Для лендинга — GIF/WebM: `ffmpeg -i terminalvas-brag.mp4 -c:v libvpx-vp9 -crf 32 -b:v 0 hero.webm`.
