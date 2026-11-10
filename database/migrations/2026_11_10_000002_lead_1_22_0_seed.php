<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Isi sekali jalan dari FT Lead 1.22.0, yang di desktop jalan saat aplikasi dibuka:
 * - harga RG-PG-20 Rp 90.000 (skuPriceSeed.SKU_PRICE_ADDITIONS), hanya kalau SKU itu belum punya harga;
 * - target per CS November 2026 basis Finance (targetCompare.FINANCE_CS_TARGETS), menimpa baris November.
 * Penanda di app_config sama dengan desktop, jadi DB yang sudah membawanya tidak diisi dua kali.
 */
return new class extends Migration
{
    private const PRICE_FLAG = 'sku_prices_added_2026_11_09';

    private const TARGET_FLAG = 'cs_targets_finance_2026_11';

    private const TARGET_MONTH = '2026-11';

    private const TARGETS = [
        'amura' => [
            ['Nurul Khadijah', 148600000], ['Siti Asiah', 139000000], ['Fetiya Rahmawati', 100400000], ['Dwi Lestari', 96000000],
            ['Melisa', 85300000], ['Putri Fauziah', 80000000], ['Maudy Fitri Fazriani', 64700000],
        ],
        'reglow' => [
            ['Agita', 109300000], ['CS Rizka', 69600000], ['CS Sefti', 68600000], ['CS Regina', 62000000],
            ['CS Dilla', 60000000], ['CS Indah', 57500000],
        ],
    ];

    public function up(): void
    {
        if (! DB::table('app_config')->where('key', self::PRICE_FLAG)->exists()) {
            DB::insert(
                "INSERT INTO sku_prices (brand, sku, product_name, end_user_price, is_gift, valid_from)
                 SELECT 'reglow', 'RG-PG-20', 'New Reglow Perfect Glowing & Whitening Serum 20ml', 90000, false, '2000-01-01'
                 WHERE NOT EXISTS (SELECT 1 FROM sku_prices WHERE brand = 'reglow' AND lower(sku) = 'rg-pg-20')"
            );
            DB::table('app_config')->insert(['key' => self::PRICE_FLAG, 'value' => now()->toIso8601String()]);
        }

        if (! DB::table('app_config')->where('key', self::TARGET_FLAG)->exists()) {
            foreach (self::TARGETS as $brand => $rows) {
                foreach ($rows as [$cs, $amount]) {
                    DB::delete('DELETE FROM cs_targets WHERE brand = ? AND month = ? AND lower(trim(cs_name)) = lower(?)', [$brand, self::TARGET_MONTH, $cs]);
                    DB::table('cs_targets')->insert(['brand' => $brand, 'month' => self::TARGET_MONTH, 'cs_name' => $cs, 'amount' => $amount]);
                }
            }
            DB::table('app_config')->insert(['key' => self::TARGET_FLAG, 'value' => now()->toIso8601String()]);
        }
    }

    public function down(): void
    {
        // Data, bukan skema: tidak dibatalkan.
    }
};
