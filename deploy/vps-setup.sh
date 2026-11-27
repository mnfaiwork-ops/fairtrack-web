#!/usr/bin/env bash
# Sekali pasang akses SSH ke VPS produksi FTWeb.
#   deploy/vps-setup.sh <ip> <path-key> [user] [port]
# Argumen yang tidak diisi akan ditanyakan. Key disalin ke ~/.ssh/ftweb_vps (izin 600),
# lalu ~/.config/ftweb/vps.env ditulis ulang dan koneksi dicek. Isi key tidak dicetak.
set -euo pipefail

OWNER=crm-sinergi
HOME_DIR=/home/$OWNER
KEY_DST=$HOME_DIR/.ssh/ftweb_vps
ENV_DIR=$HOME_DIR/.config/ftweb
ENV_FILE=$ENV_DIR/vps.env
HERE=$(cd "$(dirname "$0")" && pwd)

ask() { local v; read -r -p "$1${2:+ [$2]}: " v; echo "${v:-${2:-}}"; }

HOST=${1:-$(ask "IP / domain VPS")}
KEY_SRC=${2:-$(ask "Path file key dari IT")}
USER_SSH=${3:-$(ask "User SSH" "root")}
PORT=${4:-$(ask "Port SSH" "22")}
APP_DIR=$(ask "Folder aplikasi di VPS" "/var/www/fairtrack-web")
APP_USER=$(ask "User php-fpm di VPS" "www-data")

[ -n "$HOST" ] || { echo "IP kosong." >&2; exit 1; }
[[ "$PORT" =~ ^[0-9]+$ ]] || { echo "Port harus angka." >&2; exit 1; }
KEY_SRC=${KEY_SRC/#\~/$HOME_DIR}
[ -f "$KEY_SRC" ] || { echo "File key tidak ada: $KEY_SRC" >&2; exit 1; }

install -d -m 700 -o "$OWNER" -g "$OWNER" "$HOME_DIR/.ssh" "$ENV_DIR"

# Key PuTTY (.ppk) diubah ke format OpenSSH; selain itu disalin apa adanya.
if head -1 "$KEY_SRC" | grep -q '^PuTTY-User-Key-File'; then
  command -v puttygen >/dev/null || { echo "Key format .ppk, pasang dulu: sudo apt install putty-tools" >&2; exit 1; }
  puttygen "$KEY_SRC" -O private-openssh -o "$KEY_DST"
elif [ "$(realpath "$KEY_SRC")" != "$KEY_DST" ]; then
  if [ -f "$KEY_DST" ] && ! cmp -s "$KEY_SRC" "$KEY_DST"; then
    cp -p "$KEY_DST" "$KEY_DST.bak-$(date +%F-%H%M%S)"
    echo "Key lama disimpan sebagai $KEY_DST.bak-*"
  fi
  cp "$KEY_SRC" "$KEY_DST"
fi
chown "$OWNER:$OWNER" "$KEY_DST"; chmod 600 "$KEY_DST"
ssh-keygen -y -P '' -f "$KEY_DST" >/dev/null 2>&1 \
  || echo "Catatan: key ini pakai passphrase. Sebelum 'cek' atau 'run', jalankan: eval \$(ssh-agent) && ssh-add $KEY_DST"

umask 077
cat > "$ENV_FILE" <<EOF
# Ditulis deploy/vps-setup.sh $(date '+%F %T'). Template: deploy/vps.env.example
VPS_HOST=$HOST
VPS_PORT=$PORT
VPS_USER=$USER_SSH
VPS_SSH_KEY=$KEY_DST
VPS_APP_DIR=$APP_DIR
VPS_APP_USER=$APP_USER
EOF
chown "$OWNER:$OWNER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
echo "Tersimpan: $ENV_FILE"

echo "Cek koneksi..."
if "$HERE/vps.sh" cek; then
  echo "Selesai. Pakai: deploy/vps.sh ssh | deploy/vps.sh run '<cmd>'"
else
  echo "Koneksi gagal. Cek IP, user, port, atau apakah key ini sudah dipasang IT di VPS." >&2
  exit 1
fi
