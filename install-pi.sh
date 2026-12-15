#!/usr/bin/env bash
# Installation sur Raspberry Pi OS (Bookworm, bureau labwc/wayfire).
# À lancer depuis le dossier du projet :  bash install-pi.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
USER_NAME="$(whoami)"
PORT="${PORT:-8080}"

echo "== Paquets"
sudo apt-get update
sudo apt-get install -y nodejs npm poppler-utils python3-opencv python3-numpy unclutter || sudo apt-get install -y nodejs npm poppler-utils python3-opencv python3-numpy
if command -v chromium-browser >/dev/null; then CHROME=chromium-browser
elif command -v chromium >/dev/null; then CHROME=chromium
else sudo apt-get install -y chromium-browser || sudo apt-get install -y chromium
     CHROME=$(command -v chromium-browser || command -v chromium); fi

echo "== Dépendances Node"
cd "$DIR" && npm install --omit=dev

echo "== Service systemd (serveur)"
sudo tee /etc/systemd/system/table-jdr.service >/dev/null <<UNIT
[Unit]
Description=Table JDR
After=network-online.target
[Service]
User=$USER_NAME
WorkingDirectory=$DIR
Environment=PORT=$PORT
ExecStart=$(command -v node) $DIR/server.js
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now table-jdr

echo "== Lancement auto de l'écran table (kiosque)"
FLAGS="--kiosk --password-store=basic --noerrdialogs --disable-infobars --disable-pinch --overscroll-history-navigation=0 \
--autoplay-policy=no-user-gesture-required --touch-events=enabled --check-for-update-interval=31536000"
CMD="sleep 5; $CHROME $FLAGS http://localhost:$PORT/table"
mkdir -p ~/.config/labwc
grep -q table-jdr ~/.config/labwc/autostart 2>/dev/null || echo "sh -c '$CMD' & # table-jdr" >> ~/.config/labwc/autostart
# Résolution de l'écran de la table : 1920x1080 par défaut (bien plus fluide sur un Pi 4 qu'en 2560x1440).
# MODE=off bash install-pi.sh pour garder la résolution native de l'écran.
MODE="${MODE:-1920x1080@60}"
if [ "$MODE" != off ] && ! grep -q 'table-jdr-mode' ~/.config/labwc/autostart; then
  echo "sh -c 'o=\$(wlr-randr | head -n1 | cut -d\" \" -f1); wlr-randr --output \$o --mode $MODE' # table-jdr-mode" >> ~/.config/labwc/autostart
fi
if [ -f ~/.config/wayfire.ini ] && ! grep -q table-jdr ~/.config/wayfire.ini; then
  printf "\n[autostart]\ntablejdr = sh -c '%s'\n" "$CMD" >> ~/.config/wayfire.ini
fi

IP=$(hostname -I | awk '{print $1}')
echo
echo "Terminé. Redémarrez le Pi."
echo "  Table (TV) : http://$IP:$PORT/table"
echo "  MJ (tél.)  : http://$IP:$PORT/mj   (ou http://$(hostname).local:$PORT/mj)"
