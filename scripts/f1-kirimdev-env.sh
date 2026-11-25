#!/usr/bin/env bash
# F1 bagian A: salin key Kirimdev dari FT Lead desktop di PC ini ke .env FTWeb, lalu cek ke Kirimdev.
# Key tidak pernah dicetak. Jalankan: sudo bash scripts/f1-kirimdev-env.sh [path kirimdev.json]
set -euo pipefail
APP=/home/crm-sinergi/ClaudeCode/FTWeb
SRC=${1:-/home/crm-sinergi/.config/com.sinergigroup.fairtrack-lead/kirimdev.json}
cd "$APP"
[ -f "$SRC" ] || { echo "File key tidak ada: $SRC"; exit 1; }
BAK=".env.bak-$(date +%F-%H%M%S)"
cp -p .env "$BAK"
python3 -I - "$SRC" .env <<'PY'
import json, re, sys
src, env = sys.argv[1], sys.argv[2]
keys = json.load(open(src))
lines = open(env).read().splitlines()
for brand in ('amura', 'reglow'):
    value = keys.get(brand) or ''
    if not re.fullmatch(r'kdv_live_[A-Za-z0-9_-]{24}', value):
        sys.exit(f'Key {brand} di {src} kosong atau formatnya salah. .env tidak diubah.')
    name = f'KIRIMDEV_KEY_{brand.upper()}'
    lines = [l for l in lines if not l.startswith(name + '=')]
    lines.append(f'{name}={value}')
open(env, 'w').write('\n'.join(lines) + '\n')
PY
chmod 600 .env "$BAK"
sudo -u crm-sinergi php artisan config:clear >/dev/null
echo "Backup .env lama: $APP/$BAK"
for b in AMURA REGLOW; do
  k=$(grep "^KIRIMDEV_KEY_${b}=" .env | cut -d= -f2-)
  printf '%s HTTP ' "$b"
  curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $k" https://api.kirimdev.com/v1/me
done
echo "Benar kalau dua baris di atas 200. 401 = key dicabut, ganti key di FT Lead desktop lalu jalankan ulang."
