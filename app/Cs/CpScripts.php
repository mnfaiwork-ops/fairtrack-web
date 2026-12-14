<?php

namespace App\Cs;

use App\TodoProgram\OrderAttribution;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Naskah WA CP1/CP2 Onboarding dan Follow Up (T16, khusus web). Dipakai endpoint CS, endpoint Lead, dan
 * tool MCP manage_cp_scripts supaya aturan simpan dan rumus efektivitasnya satu.
 */
class CpScripts
{
    public const BRANDS = ['amura', 'reglow'];

    public const JALUR = ['onboarding', 'follow_ups'];

    public const STAGES = [0, 15];

    public const TAGS = ['nama', 'produk', 'resi', 'cs'];

    /** Hasil kontak yang berarti customer membalas (follow_up_resi/promo, tidak_respon, lain_lain tidak dihitung). */
    public const REPLIED_STATUSES = ['closing', 'konsultasi', 'janji_transfer', 'komplain_retur'];

    public const REPEAT_DAYS = 14;

    /**
     * Nama produk per SKU (huruf kecil) untuk penanda [produk], dari sku_prices versi terbaru. SKU gift
     * bernilai '' supaya dilewati. SKU tanpa product_name tidak ada di peta: panel CS lalu meminta CS
     * menulis produknya sendiri, bukan menyalin kode SKU ke customer.
     *
     * @return array<string, string>
     */
    public static function productNames(string $brand): array
    {
        $rows = DB::select(
            "SELECT DISTINCT ON (lower(sku)) lower(sku) AS sku, product_name, is_gift
               FROM sku_prices WHERE brand = ? AND valid_from <= to_char((now() AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD')
              ORDER BY lower(sku), valid_from DESC, id DESC",
            [$brand]
        );
        $map = [];
        foreach ($rows as $r) {
            if ($r->is_gift) {
                $map[$r->sku] = '';
            } elseif (trim((string) $r->product_name) !== '') {
                $map[$r->sku] = trim($r->product_name);
            }
        }

        return $map;
    }

    /** @return list<object> semua naskah satu brand, urut jalur, stage, sort. */
    public static function forBrand(string $brand, bool $activeOnly = false): array
    {
        $q = DB::table('cp_scripts')->where('brand', $brand);
        if ($activeOnly) {
            $q->where('active', true);
        }

        return $q->orderBy('jalur')->orderBy('stage')->orderBy('sort')->orderBy('code')
            ->get(['id', 'brand', 'jalur', 'stage', 'code', 'angle', 'body', 'active', 'sort', 'updated_at'])
            ->map(function ($r) {
                $r->active = (bool) $r->active;
                $r->stage = (int) $r->stage;
                $r->sort = (int) $r->sort;

                return $r;
            })->all();
    }

    /** @return list<string> penanda [x] di naskah yang bukan [nama], [produk], [resi], atau [cs]. */
    public static function unknownTags(string $body): array
    {
        preg_match_all('/\[([^\[\]]{1,40})\]/u', $body, $m);
        $bad = array_filter($m[1], fn ($t) => ! in_array(mb_strtolower(trim($t)), self::TAGS, true));

        return array_values(array_unique($bad));
    }

    /**
     * Simpan naskah satu set (brand, jalur, stage). Hanya tambah dan ubah; naskah tidak pernah dihapus
     * supaya kode yang sudah tercatat di jadwal tetap punya nama di tabel efektivitas.
     *
     * @param  list<array{code: string, angle?: ?string, body: string, active?: bool, sort?: int}>  $scripts
     * @return array{created: list<string>, updated: list<string>}
     */
    public static function upsert(string $brand, string $jalur, int $stage, array $scripts, ?int $userId): array
    {
        $now = Carbon::now();
        $created = [];
        $updated = [];

        DB::transaction(function () use ($brand, $jalur, $stage, $scripts, $userId, $now, &$created, &$updated) {
            foreach ($scripts as $i => $sc) {
                $code = mb_strtoupper(trim($sc['code']));
                $vals = [
                    'angle' => isset($sc['angle']) && trim((string) $sc['angle']) !== '' ? trim((string) $sc['angle']) : null,
                    'body' => trim($sc['body']),
                    'active' => (bool) ($sc['active'] ?? true),
                    'sort' => (int) ($sc['sort'] ?? $i),
                    'updated_by' => $userId,
                    'updated_at' => $now,
                ];
                $n = DB::table('cp_scripts')
                    ->where(['brand' => $brand, 'jalur' => $jalur, 'stage' => $stage, 'code' => $code])
                    ->update($vals);
                if ($n) {
                    $updated[] = $code;
                } else {
                    DB::table('cp_scripts')->insert([
                        'brand' => $brand, 'jalur' => $jalur, 'stage' => $stage, 'code' => $code,
                        ...$vals, 'created_at' => $now,
                    ]);
                    $created[] = $code;
                }
            }
        });

        return ['created' => $created, 'updated' => $updated];
    }

    /**
     * Efektivitas per kode naskah untuk satu set, dihitung dari tanda selesai sejak set itu pertama dibuat.
     * Satu baris per order (baris kembar warisan dibaca sekali). script_code NULL = tanpa naskah.
     *
     * @return array{since: ?string, rows: list<array{code: ?string, dipakai: int, dibalas: int, closing: int, repeat: int}>}
     */
    public static function effectiveness(string $brand, string $jalur, int $stage): array
    {
        $since = DB::table('cp_scripts')->where(['brand' => $brand, 'jalur' => $jalur, 'stage' => $stage])->min('created_at');
        if (! $since) {
            return ['since' => null, 'rows' => []];
        }
        $table = $jalur === 'follow_ups' ? 'follow_ups' : 'onboarding';
        $replied = implode(',', array_map(fn ($s) => "'{$s}'", self::REPLIED_STATUSES));
        $valid = OrderAttribution::VALID_ORDER_WHERE;
        $days = self::REPEAT_DAYS;

        $rows = DB::select(
            "WITH m AS (
               SELECT DISTINCT ON (s.order_id) s.order_id, s.customer_id, s.script_code, s.contact_status, s.completed_at
                 FROM {$table} s JOIN orders o0 ON o0.id = s.order_id
                WHERE o0.brand = ? AND s.stage = ? AND s.status = 'sudah' AND s.completed_at >= ?
                ORDER BY s.order_id, s.completed_at DESC, s.id DESC
             )
             SELECT m.script_code AS code,
                    count(*) AS dipakai,
                    count(*) FILTER (WHERE m.contact_status IN ({$replied})) AS dibalas,
                    count(*) FILTER (WHERE m.contact_status = 'closing') AS closing,
                    count(*) FILTER (WHERE m.customer_id IS NOT NULL AND EXISTS (
                      SELECT 1 FROM orders o WHERE o.customer_id = m.customer_id AND o.brand = ? AND o.id <> m.order_id
                        AND {$valid}
                        AND o.order_at > m.completed_at AND o.order_at <= m.completed_at + interval '{$days} days'
                    )) AS repeat14
               FROM m GROUP BY m.script_code ORDER BY m.script_code NULLS LAST",
            [$brand, $stage, $since, $brand]
        );

        return [
            'since' => Carbon::parse($since)->setTimezone('Asia/Jakarta')->format('Y-m-d'),
            'rows' => array_map(fn ($r) => [
                'code' => $r->code,
                'dipakai' => (int) $r->dipakai,
                'dibalas' => (int) $r->dibalas,
                'closing' => (int) $r->closing,
                'repeat' => (int) $r->repeat14,
            ], $rows),
        ];
    }
}
