<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Resi kembar warisan Lead: baris placeholder (order_id "0") digabung ke baris asli. */
class MergePlaceholderOrdersCommandTest extends TestCase
{
    use RefreshDatabase;

    private int $customer;

    private int $placeholder;

    private int $real;

    protected function setUp(): void
    {
        parent::setUp();
        $this->customer = DB::table('customers')->insertGetId(['customer_phone' => '6281200000001', 'total_orders' => 2, 'total_spend' => 200000]);
        $this->placeholder = DB::table('orders')->insertGetId([
            'order_id' => '0', 'reference_no' => 'REF-1', 'order_at' => '2026-06-16 10:00:00', 'status_order' => 'pending',
            'total' => 100000, 'customer_id' => $this->customer, 'brand' => 'amura',
        ]);
        $this->real = DB::table('orders')->insertGetId([
            'order_id' => '2955813', 'reference_no' => 'REF-1', 'order_at' => '2026-06-16 10:00:00', 'status_order' => 'completed',
            'total' => 100000, 'customer_id' => $this->customer, 'brand' => 'amura',
        ]);
        // Order lain tanpa kembaran tidak boleh tersentuh.
        DB::table('orders')->insert(['order_id' => '0', 'reference_no' => 'REF-SENDIRI', 'brand' => 'amura']);

        $s = fn (int $order, int $stage, string $status, ?string $note = null) => [
            'order_id' => $order, 'customer_id' => $this->customer, 'stage' => $stage, 'status' => $status, 'note' => $note,
        ];
        DB::table('follow_ups')->insert([
            $s($this->placeholder, 1, 'sudah', 'sudah chat, minat repeat'), // dikerjakan → pindah ke asli
            $s($this->real, 1, 'belum'),                                    // tugas dobel → hapus
            $s($this->placeholder, 2, 'belum'),                             // asli punya tahap 2 → hapus
            $s($this->real, 2, 'belum'),
            $s($this->placeholder, 3, 'belum'),                             // asli belum punya tahap 3 → pindah
            $s($this->placeholder, 4, 'skip'),                              // dikerjakan → pindah, asli yang skip tetap
            $s($this->real, 4, 'skip'),
        ]);
        DB::table('onboarding')->insert([$s($this->placeholder, 1, 'belum'), $s($this->real, 1, 'belum')]);
    }

    public function test_menggabungkan_ke_baris_asli(): void
    {
        $this->artisan('fairtrack:merge-placeholder-orders')
            ->expectsOutputToContain('Placeholder dihapus: 1')
            ->assertSuccessful();

        $this->assertNull(DB::table('orders')->find($this->placeholder));
        $this->assertSame(1, DB::table('orders')->where('reference_no', 'REF-SENDIRI')->count());

        $fu = DB::table('follow_ups')->orderBy('stage')->orderBy('id')->get();
        $this->assertSame([$this->real], $fu->pluck('order_id')->unique()->values()->all());
        $this->assertSame(
            ['1:sudah', '2:belum', '3:belum', '4:skip', '4:skip'],
            $fu->map(fn ($r) => "{$r->stage}:{$r->status}")->all()
        );
        $this->assertSame('sudah chat, minat repeat', $fu->first()->note);

        $onb = DB::table('onboarding')->get();
        $this->assertSame([[$this->real, 'belum']], $onb->map(fn ($r) => [$r->order_id, $r->status])->all());

        $c = DB::table('customers')->find($this->customer);
        $this->assertSame(1, (int) $c->total_orders);
        $this->assertSame(100000.0, (float) $c->total_spend);
    }

    public function test_dry_run_tidak_mengubah_apa_pun(): void
    {
        $this->artisan('fairtrack:merge-placeholder-orders', ['--dry-run' => true])
            ->expectsOutputToContain('DRY RUN')
            ->expectsOutputToContain('Placeholder dihapus: 1')
            ->assertSuccessful();

        $this->assertNotNull(DB::table('orders')->find($this->placeholder));
        $this->assertSame(7, DB::table('follow_ups')->count());
    }

    public function test_diulang_tidak_ada_yang_diproses(): void
    {
        $this->artisan('fairtrack:merge-placeholder-orders')->assertSuccessful();
        $this->artisan('fairtrack:merge-placeholder-orders')
            ->expectsOutputToContain('Placeholder dihapus: 0')
            ->assertSuccessful();
    }
}
