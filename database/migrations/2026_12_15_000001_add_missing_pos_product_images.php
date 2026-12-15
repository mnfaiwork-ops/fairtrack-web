<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    private const IMAGES = [
        'AM-PMA-30' => '/images/pos/amura/am-pma-30.webp',
        'AM-PMH-30' => '/images/pos/amura/am-pmh-30.webp',
        'RG-MASK' => '/images/pos/reglow/rg-mask.webp',
        'RG-SPOT-15' => '/images/pos/reglow/rg-spot-15.webp',
    ];

    /** Fills only products without a photo, so a photo uploaded from the POS page is never replaced. */
    public function up(): void
    {
        foreach (self::IMAGES as $sku => $path) {
            DB::table('products')->where('sku', $sku)->whereNull('image_path')->update(['image_path' => $path]);
        }
    }

    public function down(): void
    {
        DB::table('products')->whereIn('image_path', array_values(self::IMAGES))->update(['image_path' => null]);
    }
};
