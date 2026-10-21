<?php

namespace Tests\Unit;

use App\Soscom\OrderMapper;
use PHPUnit\Framework\TestCase;

/** Baris /orders/export → kolom orders, mengikuti parser.ts + csRules.ts Lead. */
class OrderMapperTest extends TestCase
{
    /** @return list<array<string, mixed>> */
    private function rows(): array
    {
        return json_decode(file_get_contents(__DIR__.'/../fixtures/soscom-orders-export.json'), true)['data'];
    }

    public function test_kolom_dipetakan_dan_string_kosong_jadi_null(): void
    {
        $o = (new OrderMapper)->map($this->rows()[0], 'amura', []);

        $this->assertSame('3831296', $o['order_id']);
        $this->assertSame('SC-TEST-0001', $o['reference_no']);
        $this->assertSame('2026-10-20 05:31:08', $o['order_at']);
        $this->assertSame('2026-10-21 07:50:00', $o['created_at_wh']);
        $this->assertSame('Nurul Khadijah', $o['cs_raw']);
        $this->assertSame(155000, $o['total']);
        $this->assertNull($o['note']);
        $this->assertNull($o['reason_return']);
        $this->assertNull($o['discount_promotion']);
        $this->assertNull($o['promotion']);
        // brand dari key yang dipakai, bukan dari SKU.
        $this->assertSame('amura', $o['brand']);
        $this->assertSame('2026-10-20 05:31:08', $o['awb_date']);
        $this->assertNull($o['complete_date']);
    }

    public function test_nomor_hp_dinormalisasi_ke_62(): void
    {
        $this->assertSame('6281200000002', (new OrderMapper)->map($this->rows()[1], 'amura', [])['customer_phone']);
        $this->assertSame('6281200000004', OrderMapper::normalizePhone('+62 812-0000-0004'));
        $this->assertSame('6281200000005', OrderMapper::normalizePhone('81200000005'));
    }

    public function test_complete_date_dari_completed_at_lalu_order_at(): void
    {
        $mapper = new OrderMapper;
        $this->assertSame('2026-10-22 13:00:00', $mapper->map($this->rows()[1], 'amura', [])['complete_date']);

        $row = $this->rows()[1];
        $row['completed_at'] = '';
        $this->assertSame('2026-10-20 09:00:00', $mapper->map($row, 'amura', [])['complete_date']);
    }

    public function test_status_fulfillment_completed_disamakan_jadi_complete(): void
    {
        // WMS sesekali mengirim 'completed' (5 order Reglow Jul–Sep 2026); data & logika Lead memakai 'complete'.
        $row = $this->rows()[1];
        $row['status_fulfillment'] = 'completed';
        $o = (new OrderMapper)->map($row, 'reglow', []);

        $this->assertSame('complete', $o['status_fulfillment']);
        $this->assertSame('2026-10-22 13:00:00', $o['complete_date']);
    }

    public function test_cs_retention_amura_dari_roster_atau_leads_repeat(): void
    {
        $mapper = new OrderMapper;
        [$nurul, $herni] = $this->rows();

        // Roster kena → retention.
        $o = $mapper->map($herni, 'amura', ['herni dwi yanti']);
        $this->assertSame('Herni Dwi Yanti', $o['cs_retention_name']);
        $this->assertNull($o['cs_new_name']);

        // Tidak di roster dan leads bukan REPEAT → CS New.
        $o = $mapper->map($herni, 'amura', []);
        $this->assertSame('Herni Dwi Yanti', $o['cs_new_name']);
        $this->assertNull($o['cs_retention_name']);

        // Amura: leads REPEAT saja cukup.
        $this->assertSame('Nurul Khadijah', $mapper->map($nurul, 'amura', [])['cs_retention_name']);
    }

    public function test_reglow_hanya_roster(): void
    {
        $row = $this->rows()[0];
        $row['leads'] = 'RO';
        $o = (new OrderMapper)->map($row, 'reglow', []);
        $this->assertSame('Nurul Khadijah', $o['cs_new_name']);
        $this->assertNull($o['cs_retention_name']);
    }
}
