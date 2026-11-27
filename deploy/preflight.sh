#!/usr/bin/env bash
# Cek server produksi sebelum deploy FairTrack Web. Hanya membaca, tidak mengubah apa pun,
# dan tidak mencetak nilai rahasia. Jalankan di VPS sebagai root (atau user dengan sudo):
#   sudo bash deploy/preflight.sh [APP_DIR] [APP_USER] [WEB_USER]
# APP_USER = pemilik folder aplikasi (menjalankan git, composer, npm, artisan, cron).
# WEB_USER = user php-fpm; kosong = dibaca dari proses php-fpm. Boleh sama dengan APP_USER.
# Setiap baris: OK, PERLU (harus dibereskan sebelum deploy), atau INFO.
set -uo pipefail

APP_DIR=${1:-/var/www/fairtrack-web}
APP_USER=${2:-www-data}
WEB_USER=${3:-$(ps -eo user,cmd | awk '/[p]hp-fpm: pool/ {print $1; exit}')}
WEB_USER=${WEB_USER:-$APP_USER}
WEB_GROUP=$(id -gn "$WEB_USER" 2>/dev/null || echo "$WEB_USER")
DOMAIN=${DOMAIN:-ft.sinergisuperapp.com}
PERLU=0
ok()    { printf 'OK     %s\n' "$*"; }
perlu() { printf 'PERLU  %s\n' "$*"; PERLU=$((PERLU+1)); }
info()  { printf 'INFO   %s\n' "$*"; }
as_app() { sudo -u "$APP_USER" -H "$@"; }

echo "== User: APP_USER=$APP_USER, WEB_USER=$WEB_USER (grup $WEB_GROUP)"
echo "== Server"
mem=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo); swp=$(awk '/SwapTotal/{print int($2/1024)}' /proc/meminfo)
if [ $((mem+swp)) -ge 3000 ]; then ok "RAM+swap ${mem}+${swp} MB"; else perlu "RAM+swap ${mem}+${swp} MB; build frontend butuh sekitar 3 GB. Tambah swap 2 GB."; fi
df_free=$(df -Pm "$(dirname "$APP_DIR")" 2>/dev/null | awk 'NR==2{print $4}')
[ "${df_free:-0}" -ge 3000 ] && ok "disk kosong ${df_free} MB" || perlu "disk kosong ${df_free:-?} MB, sisakan minimal 3 GB"

echo "== PHP"
if command -v php >/dev/null; then
  php -r 'exit(version_compare(PHP_VERSION,"8.2","<"));' && ok "PHP $(php -r 'echo PHP_VERSION;')" || perlu "PHP $(php -r 'echo PHP_VERSION;') terlalu lama, butuh >= 8.2"
  for e in pdo_pgsql pgsql mbstring xml curl bcmath intl zip openssl tokenizer ctype fileinfo; do
    php -m | grep -qix "$e" || perlu "ekstensi PHP $e belum ada"
  done
  # Versi php-fpm diambil dari fastcgi_pass server block FairTrack; server bisa punya beberapa versi php-fpm.
  NGX_CONF=$(grep -rls "root $APP_DIR/public" /etc/nginx/ 2>/dev/null | head -1)
  FPM_SOCK=$( [ -n "$NGX_CONF" ] && grep -ohE 'unix:[^;]*php[0-9.]*-fpm\.sock' "$NGX_CONF" | head -1 | sed 's/^unix://')
  if [ -n "$FPM_SOCK" ]; then
    [ -S "$FPM_SOCK" ] && ok "php-fpm socket $FPM_SOCK (dari nginx $NGX_CONF)" || perlu "socket $FPM_SOCK di nginx belum ada; php-fpm versi itu belum jalan"
  else
    ls /run/php/php*-fpm.sock >/dev/null 2>&1 && info "socket php-fpm yang ada: $(ls /run/php/php*-fpm.sock | tr '\n' ' ')(server block nginx FairTrack belum ada)" || perlu "php-fpm belum jalan"
  fi
else perlu "php belum terpasang"; fi
command -v composer >/dev/null && ok "composer ada" || perlu "composer belum terpasang"

echo "== Node"
node_major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
NODE=$(command -v node || true)
if [ -n "$NODE" ]; then
  [ "$(node_major "$NODE")" -ge 22 ] && ok "Node $(node -v)" || perlu "Node $(node -v), butuh 22 atau lebih baru"
else perlu "Node belum terpasang (butuh 22 atau lebih baru)"; fi
# Node yang dipakai cron (hitung ulang jam 02:00 dan tombol hitung ulang): NODE_BIN di .env,
# kalau kosong node di PATH crontab APP_USER (bawaan cron /usr/bin:/bin). Versinya ikut dicek:
# node lama (mis. v12 dari apt) ada di /usr/bin tapi menolak --import tsx.
CRON_PATH=$(crontab -u "$APP_USER" -l 2>/dev/null | sed -n 's/^PATH=//p' | tail -1)
CRON_PATH=${CRON_PATH:-/usr/bin:/bin}
ENV_NODE=$(sed -n 's/^NODE_BIN=//p' "$APP_DIR/.env" 2>/dev/null | tail -1 | tr -d '"')
CRON_NODE=${ENV_NODE:-$(PATH=$CRON_PATH command -v node || true)}
if [ -z "$CRON_NODE" ] || [ ! -x "$CRON_NODE" ]; then
  perlu "cron tidak menemukan node (PATH $CRON_PATH); isi NODE_BIN=${NODE:-<path node>} di .env lalu php artisan config:cache"
elif [ "$(node_major "$CRON_NODE")" -ge 22 ]; then
  ok "node dari cron: $CRON_NODE $("$CRON_NODE" -v)${ENV_NODE:+ (NODE_BIN)}"
else
  perlu "node dari cron $CRON_NODE $("$CRON_NODE" -v 2>/dev/null) terlalu lama; isi NODE_BIN=${NODE:-<path node 22+>} di .env lalu php artisan config:cache"
fi

echo "== PostgreSQL"
if command -v psql >/dev/null && sudo -u postgres psql -tAc 'select 1' >/dev/null 2>&1; then
  ok "server $(sudo -u postgres psql -tAc 'show server_version' | cut -d' ' -f1), client $(pg_restore --version | awk '{print $3}')"
  info "dump dari PC kantor dibuat dengan PostgreSQL 18; pg_restore di sini harus versi 18 juga (atau pakai dump format SQL biasa)"
  q() { sudo -u postgres psql -tAc "$1" 2>/dev/null; }
  pgmaj=$(q 'show server_version_num' | cut -c1-2)
  [ "${pgmaj:-0}" -ge 16 ] && ok "PostgreSQL >= 16" \
    || perlu "PostgreSQL $pgmaj: fungsi tanggal gateway Lead memakai pg_input_is_valid (baru ada di 16). Migrasi lolos, tapi query Lead yang memakai date()/strftime() error saat dijalankan. Pakai 16+ (disarankan 18, sama dengan PC kantor)"
  [ "$(q "select 1 from pg_roles where rolname='fairtrack'")" = 1 ] && ok "role fairtrack ada" || perlu "role fairtrack belum ada (lihat Bagian A langkah 3)"
  [ "$(q "select 1 from pg_database where datname='fairtrack_web'")" = 1 ] && ok "DB fairtrack_web ada" || perlu "DB fairtrack_web belum ada"
  [ "$(q "select 1 from pg_roles where rolname='fairtrack_lead_ro'")" = 1 ] && ok "role fairtrack_lead_ro ada" \
    || perlu "role fairtrack_lead_ro belum ada: halaman Lead akan error. Jalankan database/sql/lead_readonly_role.sql SEBELUM migrate"
else perlu "PostgreSQL belum jalan atau psql tidak ada"; fi

echo "== Kode dan git"
if [ -f "$APP_DIR/artisan" ]; then
  ok "repo ada di $APP_DIR"
  owner=$(stat -c '%U' "$APP_DIR")
  [ "$owner" = "$APP_USER" ] && ok "pemilik $APP_DIR = $APP_USER" || perlu "pemilik $APP_DIR = $owner, harus $APP_USER (git akan menolak: dubious ownership)"
  as_app git -C "$APP_DIR" ls-remote origin master >/dev/null 2>&1 && ok "$APP_USER bisa git pull dari GitHub" \
    || perlu "$APP_USER tidak bisa akses repo (repo PRIVATE). Pasang deploy key read-only di GitHub untuk $APP_USER"
  [ -z "$(as_app git -C "$APP_DIR" status --short 2>/dev/null)" ] && ok "tidak ada perubahan lokal" || perlu "ada perubahan lokal di repo server (git status)"
else perlu "belum ada repo di $APP_DIR (Bagian A langkah 2)"; fi
APP_HOME=$(getent passwd "$APP_USER" | cut -d: -f6)
if as_app test -w "$APP_HOME"; then ok "home $APP_USER ($APP_HOME) bisa ditulis untuk cache npm/composer"
else perlu "home $APP_USER ($APP_HOME) tidak bisa ditulis: npm ci dan composer gagal EACCES. Buat $APP_HOME/.npm dan $APP_HOME/.cache milik $APP_USER"; fi

echo "== .env"
ENV="$APP_DIR/.env"
if [ -f "$ENV" ]; then
  perm=$(stat -c '%a' "$ENV"); og=$(stat -c '%U:%G' "$ENV")
  if { [ "$perm" = 640 ] && [ "${og#*:}" = "$WEB_GROUP" ]; } || { [[ "$perm" =~ ^6[04]0$ ]] && [ "${og%:*}" = "$WEB_USER" ]; }; then ok ".env $og $perm"
  else perlu ".env $og $perm; harus 640 dan terbaca php-fpm ($WEB_USER): sudo chown $APP_USER:$WEB_GROUP .env && sudo chmod 640 .env"; fi
  val() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- | tr -d '"'; }
  for k in APP_KEY DB_PASSWORD LEAD_RO_DB_PASSWORD; do [ -n "$(val $k)" ] && ok "$k terisi" || perlu "$k kosong"; done
  for k in SOSCOM_KEY_AMURA SOSCOM_KEY_REGLOW KIRIMDEV_KEY_AMURA KIRIMDEV_KEY_REGLOW EVERPRO_CLIENT_KEY_AMURA EVERPRO_CLIENT_KEY_REGLOW; do
    [ -n "$(val $k)" ] && ok "$k terisi" || info "$k kosong (fitur terkait mati sampai diisi Fai)"; done
  [ "$(val APP_ENV)" = production ] && ok "APP_ENV=production" || perlu "APP_ENV harus production"
  [ "$(val APP_DEBUG)" = false ] && ok "APP_DEBUG=false" || perlu "APP_DEBUG harus false (kalau true, error membocorkan isi .env)"
  [ "$(val APP_URL)" = "https://$DOMAIN" ] && ok "APP_URL benar" || perlu "APP_URL harus https://$DOMAIN"
  [ "$(val SESSION_SECURE_COOKIE)" = true ] && ok "SESSION_SECURE_COOKIE=true" || perlu "SESSION_SECURE_COOKIE harus true"
  [ "$(val EVERPRO_API_URL)" != "" ] && ! val EVERPRO_API_URL | grep -qi sandbox && ok "EVERPRO_API_URL bukan sandbox" || info "EVERPRO_API_URL kosong/sandbox"
else perlu "belum ada $ENV (salin dari deploy/env.production.example)"; fi

echo "== Jaringan keluar"
for u in https://wms-api.sinergisuperapp.com https://api.kirimdev.com https://github.com https://registry.npmjs.org; do
  c=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$u"); [ "$c" != 000 ] && ok "bisa menjangkau $u" || perlu "tidak bisa menjangkau $u (firewall keluar / DNS)"
done

echo "== Web"
command -v nginx >/dev/null && nginx -t >/dev/null 2>&1 && ok "nginx -t lolos" || perlu "nginx belum ada atau konfigurasinya error"
grep -rqs "root $APP_DIR/public" /etc/nginx/ && ok "nginx root = $APP_DIR/public" || perlu "belum ada server block nginx dengan root $APP_DIR/public"
c=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$DOMAIN/up"); [ "$c" = 200 ] && ok "https://$DOMAIN/up 200" \
  || info "https://$DOMAIN/up = $c (wajar sebelum deploy pertama; kalau 000 cek DNS dan sertifikat TLS)"
getent hosts "$DOMAIN" >/dev/null && ok "DNS $DOMAIN -> $(getent hosts "$DOMAIN" | awk '{print $1; exit}')" || perlu "DNS $DOMAIN belum mengarah ke mana pun"

echo "== Cron dan izin"
crontab -u "$APP_USER" -l 2>/dev/null | grep -q 'schedule:run' && ok "cron schedule:run di crontab $APP_USER" || perlu "cron schedule:run belum ada di crontab $APP_USER"
crontab -u root -l 2>/dev/null | grep -q 'artisan' && perlu "ada artisan di crontab root; pindahkan ke $APP_USER (log jadi milik root, MCP rusak)"
if [ -d "$APP_DIR/storage" ]; then
  # Cron (APP_USER) dan php-fpm (WEB_USER) menulis file yang sama: semua harus grup WEB_GROUP dan bisa ditulis grup.
  n=$(find "$APP_DIR/storage" "$APP_DIR/bootstrap/cache" \( -not -group "$WEB_GROUP" -o -not -perm -g+w \) 2>/dev/null | wc -l)
  [ "$n" = 0 ] && ok "storage dan bootstrap/cache grup $WEB_GROUP, bisa ditulis grup" \
    || perlu "$n file/folder di storage atau bootstrap/cache bukan grup $WEB_GROUP atau tidak bisa ditulis grup (lihat DEPLOY-AGENT.md 6d)"
  if [ "$APP_USER" != "$WEB_USER" ]; then
    id -nG "$APP_USER" | tr ' ' '\n' | grep -qx "$WEB_GROUP" && ok "$APP_USER anggota grup $WEB_GROUP" \
      || perlu "$APP_USER bukan anggota grup $WEB_GROUP: sudo usermod -aG $WEB_GROUP $APP_USER"
    d=$(find "$APP_DIR/storage" -type d -not -perm -g+s 2>/dev/null | wc -l)
    [ "$d" = 0 ] && ok "folder storage setgid" || perlu "$d folder storage belum setgid (file baru tidak ikut grup $WEB_GROUP): sudo find storage bootstrap/cache -type d -exec chmod g+s {} +"
  fi
fi
[ "$(timedatectl show -p Timezone --value 2>/dev/null)" = Asia/Jakarta ] && ok "zona waktu server Asia/Jakarta" || info "zona waktu server $(timedatectl show -p Timezone --value 2>/dev/null); jadwal tetap ikut Asia/Jakarta dari config, log sistem saja yang beda"

echo
[ "$PERLU" = 0 ] && echo "Siap deploy." || echo "$PERLU hal PERLU dibereskan dulu."
exit $(( PERLU > 0 ))
