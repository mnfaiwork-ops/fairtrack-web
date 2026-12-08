#!/usr/bin/env bash
# Akses VPS produksi memakai ~/.config/ftweb/vps.env. Tidak mencetak isi file itu.
#   deploy/vps.sh cek          cek file, izin, dan koneksi SSH
#   deploy/vps.sh ssh          buka shell di VPS
#   deploy/vps.sh run '<cmd>'  jalankan satu perintah di VPS, dari VPS_APP_DIR
#   deploy/vps.sh get <r> <l>  salin file dari VPS (<r>) ke lokal (<l>)
set -euo pipefail

ENV_FILE="${FTWEB_VPS_ENV:-/home/crm-sinergi/.config/ftweb/vps.env}"
[ -f "$ENV_FILE" ] || { echo "Tidak ada $ENV_FILE. Salin dari deploy/vps.env.example." >&2; exit 1; }
perm=$(stat -c '%a' "$ENV_FILE")
[ "$perm" = "600" ] || { echo "Izin $ENV_FILE = $perm, harus 600 (chmod 600)." >&2; exit 1; }

set -a; . "$ENV_FILE"; set +a
for v in VPS_HOST VPS_USER VPS_SSH_KEY VPS_APP_DIR; do
  [ -n "${!v:-}" ] || { echo "$v kosong di $ENV_FILE." >&2; exit 1; }
done
KEY="$VPS_SSH_KEY"
[ -f "$KEY" ] || { echo "SSH key tidak ditemukan: $VPS_SSH_KEY" >&2; exit 1; }

SSH=(ssh -i "$KEY" -p "${VPS_PORT:-22}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes "$VPS_USER@$VPS_HOST")

case "${1:-}" in
  cek) "${SSH[@]}" "cd '$VPS_APP_DIR' && echo 'SSH ok' && git log --oneline -1" ;;
  ssh) "${SSH[@]/BatchMode=yes/BatchMode=no}" -t "cd '$VPS_APP_DIR'; exec \$SHELL -l" ;;
  run) shift; "${SSH[@]}" "cd '$VPS_APP_DIR' && $*" ;;
  get)
    [ $# -eq 3 ] || { echo "Pakai: deploy/vps.sh get <remote> <local>" >&2; exit 1; }
    scp -i "$KEY" -P "${VPS_PORT:-22}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes "$VPS_USER@$VPS_HOST:$2" "$3"
    ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
