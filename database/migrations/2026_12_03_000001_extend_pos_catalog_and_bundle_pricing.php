<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('products', function (Blueprint $t) {
            $t->text('sku')->nullable()->after('name');
            $t->text('category')->nullable()->after('sku');
            $t->text('image_path')->nullable()->after('category');
            $t->timestampTz('updated_at')->nullable();
            $t->text('updated_by')->nullable();
        });

        Schema::table('bundles', function (Blueprint $t) {
            $t->text('sku')->nullable()->after('name');
            $t->text('category')->nullable()->after('sku');
            $t->text('image_path')->nullable()->after('category');
            $t->double('display_price')->nullable()->after('total_price');
            $t->double('end_user_price')->nullable()->after('display_price');
            $t->double('level_1')->nullable()->after('end_user_price');
            $t->double('level_2')->nullable()->after('level_1');
            $t->double('level_3')->nullable()->after('level_2');
            $t->double('level_4')->nullable()->after('level_3');
            $t->double('level_5')->nullable()->after('level_4');
            $t->timestampTz('updated_at')->nullable();
            $t->text('updated_by')->nullable();
        });

        // Backfill end_user_price pada bundle eksisting dari total_price.
        DB::table('bundles')
            ->whereNull('end_user_price')
            ->update(['end_user_price' => DB::raw('total_price')]);

        // Petakan foto WebP transparan, SKU, dan kategori pada produk eksisting yang cocok namanya.
        $catalogMeta = [
            'amura' => [
                'amura gold serum 15ml' => ['AM-GS-15', 'Serum', '/images/pos/amura/am-gs-15.webp'],
                'amura vit c serum 15ml' => ['AM-VC-15', 'Serum', '/images/pos/amura/am-vc-15.webp'],
                'amura stay young retinol serum 15ml' => ['AM-RS-15', 'Serum', '/images/pos/amura/am-rs-15.webp'],
                'amura ageless ultra day cream 10g' => ['AM-DC-10', 'Moisturizer', '/images/pos/amura/am-dc-10.webp'],
                'amura ageless ultra night cream 10g' => ['AM-NC-10', 'Moisturizer', '/images/pos/amura/am-nc-10.webp'],
                'amura stay young facewash 60g' => ['AM-FW-60', 'Cleanser', '/images/pos/amura/am-fw-60.webp'],
                'amura stay young toner 100ml' => ['AM-TN-100', 'Toner', '/images/pos/amura/am-tn-100.webp'],
                'amura rich night pro-age cream 30g' => ['AM-RNC-30', 'Moisturizer', '/images/pos/amura/am-rnc-30.webp'],
                'amura hydraglow pro-age cream 30g' => ['AM-HDC-30', 'Moisturizer', '/images/pos/amura/am-hdc-30.webp'],
                'amura essential gentle cleanser 110ml' => ['AM-EGC-110', 'Cleanser', '/images/pos/amura/am-egc-110.webp'],
                'amura bright enhancing serum 20ml' => ['AM-BES-20', 'Serum', '/images/pos/amura/am-bes-20.webp'],
                'amura eye-see peptide serum 10ml' => ['AM-EPS-10', 'Serum', '/images/pos/amura/am-eps-10.webp'],
                'amura pro-age serum 20ml' => ['AM-PAS-20', 'Serum', '/images/pos/amura/am-pas-20.webp'],
                'amura new gold serum 20ml' => ['AM-NGS-20', 'Serum', '/images/pos/amura/am-ngs-20.webp'],
                'amura cerabright barrier sunscreen spf 50 30ml' => ['AM-SB-30', 'Sunscreen', '/images/pos/amura/am-sb-30.webp'],
                'amura spotless radiance dark spot treatment 10ml' => ['AM-SRT-10', 'Treatment', '/images/pos/amura/am-srt-10.webp'],
                'amura pudding moisturizer antiaging 30g' => ['AM-PMA-30', 'Moisturizer', null],
                'amura pudding moisturizer hydrating 30g' => ['AM-PMH-30', 'Moisturizer', null],
                'amura uv defense tinted sunscreen spf 40 20ml' => ['AM-TS-20', 'Sunscreen', '/images/pos/amura/am-ts-20.webp'],
                'amura ginseng pdrn radiant cream 20g' => ['AM-PDRN-C20', 'Moisturizer', '/images/pos/amura/am-pdrn-cream.webp'],
                'amura ginseng pdrn intensive radiant serum 20ml' => ['AM-PDRN-S20', 'Serum', '/images/pos/amura/am-pdrn-serum.webp'],
                'amura pdrn bundle cream + serum' => ['AM-PDRN-BND', 'Bundle', '/images/pos/amura/am-pdrn-bundle.webp'],
                'amura double action body serum' => ['AM-BS-100', 'Body Care', '/images/pos/amura/am-body-serum.webp'],
            ],
            'reglow' => [
                'reglow new rejuvenating intensive cream 20g' => ['RG-RIC-20', 'Cream', '/images/pos/reglow/rg-ric-20.webp'],
                'reglow new skin purifying & balancing 2in1 toner 150ml' => ['RG-TNR-150', 'Toner', '/images/pos/reglow/rg-tnr-150.webp'],
                'reglow new skin purifying & cleansing facial wash 90ml' => ['RG-FW-90', 'Facial Wash', '/images/pos/reglow/rg-fw-90.webp'],
                'reglow new intensive whitening night cream 20g' => ['RG-NC-20', 'Cream', '/images/pos/reglow/rg-nc-20.webp'],
                'reglow new perfect glowing & whitening serum 20ml' => ['RG-SER-20', 'Serum', '/images/pos/reglow/rg-ser-20.webp'],
                'reglow ultimate glow sheetmask' => ['RG-MASK', 'Mask', null],
                'reglow triple exfoliate peeling solution 20ml' => ['RG-PEEL-20', 'Treatment', '/images/pos/reglow/rg-peel-20.webp'],
                'reglow ceramides expert hydrating toner 100ml' => ['RG-CTNR-100', 'Toner', '/images/pos/reglow/rg-ctnr-100.webp'],
                'reglow 7x ceramide barrier repair moisturizer gel 30g' => ['RG-MOIST-30', 'Cream', '/images/pos/reglow/rg-moist-30.webp'],
                'reglow advance hydration facial foam 100ml' => ['RG-HFF-100', 'Facial Wash', '/images/pos/reglow/rg-hff-100.webp'],
                'reglow double action spot gel 15ml' => ['RG-SPOT-15', 'Treatment', null],
                'reglow sunscreen luxury glow up protection 30ml' => ['RG-SUN-30', 'Sunscreen', '/images/pos/reglow/rg-sun-30.webp'],
                'reglow skin boosting body lotion 50ml' => ['RG-BL-50', 'Body Care', '/images/pos/reglow/rg-bl-50.webp'],
                'reglow skin boosting body lotion 180ml' => ['RG-BL-180', 'Body Care', '/images/pos/reglow/rg-bl-180.webp'],
                'reglow 5 seconds peeling solution 50ml' => ['RG-5SEC-50', 'Treatment', '/images/pos/reglow/rg-5sec-50.webp'],
                'reglow e-lash and e-brow daily serum 4ml' => ['RG-ELASH-4', 'Serum', '/images/pos/reglow/rg-elash-4.webp'],
                'reglow instant tone-up sunscreen 30ml' => ['RG-TSUN-30', 'Sunscreen', null],
                'reglow protect+ hydrating physical sunscreen 30ml' => ['RG-PSUN-30', 'Sunscreen', '/images/pos/reglow/rg-psun-30.webp'],
                'reglow glow & glazed wrapping mask 50g' => ['RG-WMASK-50', 'Mask', '/images/pos/reglow/rg-wmask-50.webp'],
                'reglow rice pdrn brightening day cream' => ['RG-PDRN-DC', 'Cream', null],
                'reglow rice pdrn radiant night cream' => ['RG-PDRN-NC', 'Cream', null],
                'reglow rice pdrn pore cleanser' => ['RG-PDRN-CL', 'Facial Wash', null],
                'reglow rice pdrn hydra smooth essence' => ['RG-PDRN-ES', 'Toner', null],
                'reglow rice pdrn boosting serum' => ['RG-PDRN-SR', 'Serum', null],
                'reglow rice pdrn hydra smooth essence pad' => ['RG-PDRN-PD', 'Toner', null],
            ],
        ];

        $rows = DB::table('products')->get(['id', 'brand', 'name', 'sku', 'category', 'image_path']);
        foreach ($rows as $row) {
            $key = mb_strtolower(trim((string) $row->name));
            $meta = $catalogMeta[$row->brand][$key] ?? null;
            if (! $meta) {
                continue;
            }
            $updates = [];
            if ($row->sku === null && $meta[0] !== null) {
                $updates['sku'] = $meta[0];
            }
            if ($row->category === null && $meta[1] !== null) {
                $updates['category'] = $meta[1];
            }
            if ($row->image_path === null && $meta[2] !== null) {
                $updates['image_path'] = $meta[2];
            }
            if ($updates) {
                DB::table('products')->where('id', $row->id)->update($updates);
            }
        }
    }

    public function down(): void
    {
        Schema::table('bundles', function (Blueprint $t) {
            $t->dropColumn([
                'sku', 'category', 'image_path',
                'display_price', 'end_user_price', 'level_1', 'level_2', 'level_3', 'level_4', 'level_5',
                'updated_at', 'updated_by',
            ]);
        });

        Schema::table('products', function (Blueprint $t) {
            $t->dropColumn(['sku', 'category', 'image_path', 'updated_at', 'updated_by']);
        });
    }
};
