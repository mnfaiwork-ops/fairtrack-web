<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** app_config (pengaturan Lead) untuk getConfig()/setConfig() di frontend web; admin+. */
class ConfigController extends Controller
{
    /** Kunci pengaturan UI Lead yang boleh ditulis lewat API (kunci internal server seperti cltv_as_of & kirimdev_sync_last:* ditolak). */
    private const WRITABLE_KEYS = [
        'gmv_basis',
        'name_threshold',
        'address_threshold',
        'amura_prefix',
        'reglow_prefix',
        'blast_rate_marketing',
        'blast_rate_utility',
        'blast_rate_otp',
        'blast_rate_marketing_everpro',
        'dead_customer_auto_exclude',
        'dead_customer_exclude_categories',
        'rfm_last_calculated_at',
        'rfm_rules_version',
        'customer_order_stats_v1_done',
        'cs_new_nov_2026_done',
        'import_batch_brand_backfill_v1_done',
        'schedule_backfill_v1_done',
    ];

    private const WRITABLE_PATTERNS = [
        '/^report_weekly_target:(amura|reglow):(finance|internal):\d{4}-\d{2}$/',
        '/^report_weekly_weeks:(amura|reglow):\d{4}-\d{2}$/',
    ];

    public function show(string $key): JsonResponse
    {
        return response()->json(['key' => $key, 'value' => DB::table('app_config')->where('key', $key)->value('value')]);
    }

    public function update(Request $request, string $key): JsonResponse
    {
        if (! $this->isWritableKey($key)) {
            return response()->json(['error' => 'Kunci konfigurasi ini dikelola sistem dan tidak dapat diubah lewat API'], 422);
        }

        $value = $request->validate(['value' => ['present', 'nullable', 'string', 'max:50000']])['value'];
        DB::table('app_config')->upsert([['key' => $key, 'value' => $value]], ['key'], ['value']);

        return response()->json(['key' => $key, 'value' => $value]);
    }

    private function isWritableKey(string $key): bool
    {
        if (in_array($key, self::WRITABLE_KEYS, true)) {
            return true;
        }
        foreach (self::WRITABLE_PATTERNS as $pattern) {
            if (preg_match($pattern, $key) === 1) {
                return true;
            }
        }

        return false;
    }
}
