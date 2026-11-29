#!/bin/sh
# Сборка video/out/terminalvas-brag.mp4 (1600x900, 15 fps, без звука) из кадров, снятых record.mjs.
# Окно «выемки» (notch) накладывается сверху по центру.
set -e
cd "$(dirname "$0")/out"
ffmpeg -y -hide_banner -loglevel error -ss 3.4 -framerate 15 -i frames/board/%05d.jpg -ss 3.4 -framerate 15 -i frames/notch/%05d.png \
  -filter_complex "[0:v]scale=1600:900:flags=lanczos[b];[1:v]format=rgba,scale=560:460[n];[b][n]overlay=(W-w)/2:0:shortest=1,format=yuv420p" \
  -c:v libx264 -crf 18 -preset medium -movflags +faststart terminalvas-brag.mp4
echo "→ video/out/terminalvas-brag.mp4"
