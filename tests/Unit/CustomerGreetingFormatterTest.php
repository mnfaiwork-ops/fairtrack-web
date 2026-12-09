<?php

namespace Tests\Unit;

use App\TodoProgram\CustomerGreetingFormatter;
use PHPUnit\Framework\TestCase;

class CustomerGreetingFormatterTest extends TestCase
{
    public function test_sanitasi_nama_panggilan_kasus_nyata(): void
    {
        foreach (['Bu', 'Hj.', 'dr', 'A', 'Butik'] as $shortOrTitle) {
            $res = CustomerGreetingFormatter::format($shortOrTitle);
            $this->assertNull($res['name'], "Seharusnya null untuk '{$shortOrTitle}'");
            $this->assertTrue($res['needs_check']);
            $this->assertSame('Cek panggilan', $res['flag']);
        }

        $jesi = CustomerGreetingFormatter::format('Jesi Salon');
        $this->assertSame('Jesi', $jesi['name']);
        $this->assertNull($jesi['flag']);

        $cantik = CustomerGreetingFormatter::format('Butik Cantik');
        $this->assertSame('Cantik', $cantik['name']);
        $this->assertNull($cantik['flag']);

        $budi = CustomerGreetingFormatter::format('Bpk. Budi');
        $this->assertSame('Budi', $budi['name']);
        $this->assertTrue($budi['needs_check']);
        $this->assertSame('Cek panggilan', $budi['flag']);
    }

    public function test_render_template_tanpa_spasi_ganda_atau_spasi_sebelum_tanda_baca(): void
    {
        $r1 = CustomerGreetingFormatter::renderTemplate('Halo Bunda [nama], salam kenal dari [nama CS]!', 'Bu', 'Siti Asiah');
        $this->assertSame('Halo Bunda, salam kenal dari Asiah!', $r1['body']);
        $this->assertSame('Cek panggilan', $r1['flag']);

        $r2 = CustomerGreetingFormatter::renderTemplate('Halo Kak [nama] 😊', 'Hj.', 'Dwi Lestari');
        $this->assertSame('Halo Kak 😊', $r2['body']);

        $r3 = CustomerGreetingFormatter::renderTemplate('Halo Bunda [nama], salam kenal dari [nama CS]', 'Bpk. Budi / WA 0812', 'Siti Asiah');
        $this->assertSame('Halo Bunda Budi, salam kenal dari Asiah', $r3['body']);
        $this->assertSame('Cek panggilan', $r3['flag']);
    }
}
