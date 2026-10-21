<?php

namespace App\Soscom;

/**
 * Satu baris /orders/export → kolom tabel orders. Padanan parser.ts (parseWarehouseFile) dan
 * csRules.ts (isRetentionRow) di FairTrack Lead; label status API sama dengan export xlsx.
 */
class OrderMapper
{
    /** Kolom API → kolom orders yang namanya beda; sisanya bernama sama. */
    private const RENAMED = ['created' => 'created_at_wh', 'customer_service' => 'cs_raw'];

    private const TEXT = [
        'order_id', 'reference_no', 'order_at', 'created_at_wh', 'leads', 'cs_raw',
        'customer_name', 'customer_phone', 'customer_address', 'customer_district', 'product_summary',
        'payment_method', 'courier_type', 'courier', 'courier_services', 'warehouse', 'awb',
        'status_order', 'status_fulfillment', 'note', 'reason_return',
    ];

    private const NUMERIC = [
        'qty', 'product_price', 'shipping_fee', 'cod_fee', 'discount', 'discount_shipping_fee',
        'other_fee', 'total',
    ];

    /**
     * @param  array<string, mixed>  $row
     * @param  list<string>  $roster  nama CS retention brand ini, huruf kecil
     * @return array<string, mixed>
     */
    public function map(array $row, string $brand, array $roster): array
    {
        $in = [];
        foreach ($row as $key => $value) {
            $in[self::RENAMED[$key] ?? $key] = $value;
        }

        $o = [];
        foreach (self::TEXT as $col) {
            $o[$col] = $this->text($in[$col] ?? null);
        }
        foreach (self::NUMERIC as $col) {
            $o[$col] = is_numeric($in[$col] ?? null) ? $in[$col] + 0 : null;
        }
        // Tidak ada di API; hanya terisi dari export xlsx lama.
        $o['discount_promotion'] = null;
        $o['promotion'] = null;

        // WMS sesekali mengirim kode mentah 'completed'; data & logika Lead memakai label 'complete'.
        if ($o['status_fulfillment'] === 'completed') {
            $o['status_fulfillment'] = 'complete';
        }

        $o['brand'] = $brand;
        if ($o['customer_phone'] !== null) {
            $o['customer_phone'] = self::normalizePhone($o['customer_phone']);
        }

        $retention = $this->isRetention($o['leads'], $brand, $o['cs_raw'], $roster);
        $o['cs_new_name'] = $retention ? null : $o['cs_raw'];
        $o['cs_retention_name'] = $retention ? $o['cs_raw'] : null;

        $o['awb_date'] = $o['awb'] !== null ? $o['order_at'] : null;
        // xlsx tidak punya tanggal selesai, jadi Lead memakai order_at; API punya completed_at.
        $o['complete_date'] = $o['status_fulfillment'] === 'complete'
            ? ($this->text($in['completed_at'] ?? null) ?? $o['order_at'])
            : null;

        return $o;
    }

    public static function normalizePhone(string $raw): string
    {
        $digits = preg_replace('/\D/', '', $raw);
        if (str_starts_with($digits, '0')) {
            return '62'.substr($digits, 1);
        }

        return str_starts_with($digits, '8') ? '62'.$digits : $digits;
    }

    /** Reglow: roster saja. Amura: roster, atau leads REPEAT (handle gabungan "A & B" tak bisa masuk roster). */
    private function isRetention(?string $leads, string $brand, ?string $csRaw, array $roster): bool
    {
        if (in_array(mb_strtolower(trim((string) $csRaw)), $roster, true)) {
            return true;
        }
        if ($brand === 'reglow') {
            return false;
        }

        return strtoupper(trim((string) $leads)) === 'REPEAT';
    }

    private function text(mixed $value): ?string
    {
        if ($value === null || ! is_scalar($value)) {
            return null;
        }
        $value = trim((string) $value);

        return $value === '' ? null : $value;
    }
}
