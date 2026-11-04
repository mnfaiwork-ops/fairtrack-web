<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CustomerApiTest extends TestCase
{
    use RefreshDatabase;

    private function cs(): User
    {
        return User::create([
            'username' => 'nurul', 'display_name' => 'Nurul Khadijah', 'role' => 'cs',
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function customer(string $name, string $cs = 'Nurul Khadijah', array $order = []): int
    {
        static $n = 0;
        $n++;
        $id = DB::table('customers')->insertGetId(['customer_name' => $name, 'customer_phone' => "08{$n}", 'brand' => 'amura']);
        DB::table('orders')->insert([
            'order_id' => "O{$n}", 'reference_no' => "R{$n}", 'customer_id' => $id, 'brand' => 'amura', 'total' => 100000,
            'order_at' => '2026-10-10 10:00:00+07', 'cs_retention_name' => $cs, ...$order,
        ]);

        return $id;
    }

    public function test_daftar_detail_dan_pencarian_hanya_pelanggan_milik_cs(): void
    {
        $mine = $this->customer('Ani Milik');
        $other = $this->customer('Ani Lain', 'Agita');
        $this->actingAs($this->cs());

        $this->assertSame([$mine], array_column($this->getJson('/api/customers')->assertOk()->json('rows'), 'id'));
        $this->assertSame(1, $this->getJson('/api/customers')->json('total'));
        $this->getJson("/api/customers/{$mine}")->assertOk()->assertJsonPath('customer.id', $mine);
        $this->getJson("/api/customers/{$other}")->assertNotFound();
        $this->putJson("/api/customers/{$other}", ['customer_name' => 'X', 'customer_phone' => '1', 'brand' => 'amura'])->assertNotFound();
        $this->assertSame([$mine], array_column($this->getJson('/api/tracker/customers?q=ani&brand=amura')->json('customers'), 'id'));
    }

    public function test_pelanggan_cs_lain_tidak_bisa_dipakai_di_tracker_dan_todo(): void
    {
        $other = $this->customer('Ani Lain', 'Agita');
        $this->actingAs($this->cs());

        $this->postJson('/api/tracker/entries', [
            'customer_id' => $other, 'customer_name' => 'Ani', 'customer_phone' => null,
            'channel' => 'organic_wa', 'status' => 'closing', 'note' => null,
        ])->assertUnprocessable();
        $this->postJson('/api/todos', [
            'title' => 'T', 'description' => null, 'deadline' => null, 'priority' => 'sedang', 'brand' => null,
            'source_segment' => null, 'customer_ids' => [$other],
        ])->assertUnprocessable();
        $this->assertNull(DB::table('customers')->find($other)->last_closing_at);
    }

    public function test_pelanggan_manual_masuk_daftar_pembuatnya(): void
    {
        $this->actingAs($cs = $this->cs());

        $id = $this->postJson('/api/customers', [
            'customer_name' => ' Baru ', 'customer_phone' => ' 0899 ', 'brand' => 'amura',
        ])->assertCreated()->json('id');

        $this->assertSame('Baru', DB::table('customers')->find($id)->customer_name);
        $this->assertSame($cs->id, DB::table('customers')->find($id)->created_by);
        $this->assertSame([$id], array_column($this->getJson('/api/customers')->json('rows'), 'id'));
        $this->assertSame($id, $this->getJson('/api/customers/by-phone?phone=0899')->json('customer.id'));
    }

    public function test_detail_menggabungkan_riwayat_kontak_dan_baris_kembar_jadi_satu(): void
    {
        $id = $this->customer('Ani');
        $order = DB::table('orders')->where('customer_id', $id)->value('id');
        DB::table('follow_ups')->insert([
            ['order_id' => $order, 'customer_id' => $id, 'stage' => 15, 'scheduled_date' => '2026-10-20', 'status' => 'sudah', 'channel' => 'organic_wa'],
            ['order_id' => $order, 'customer_id' => $id, 'stage' => 15, 'scheduled_date' => '2026-10-20', 'status' => 'belum', 'channel' => null],
        ]);
        DB::table('everpro_blasts')->insert(['customer_id' => $id, 'to_number' => '08', 'broadcast_name' => 'B', 'blast_status' => 'read', 'created_at_wib' => '25-10-2026 8:00:10']);
        $this->actingAs($this->cs());

        $detail = $this->getJson("/api/customers/{$id}")->assertOk();

        $this->assertCount(1, $detail->json('followUps'));
        $this->assertSame(['2026-10-25 08:00:10', '2026-10-20'], array_column($detail->json('contactHistory'), 'date'));
    }

    public function test_dead_customer_status_dan_batas_pemilik(): void
    {
        $mine = $this->customer('Ani');
        $other = $this->customer('Lain', 'Agita');
        $this->actingAs($this->cs());
        $body = ['customer_id' => $mine, 'category' => 'lainnya', 'custom_reason' => 'x', 'note' => null];

        $this->putJson('/api/dead-customers', $body)->assertOk();
        $this->assertSame('Nurul Khadijah', DB::table('dead_customers')->value('flagged_by'));
        $id = DB::table('dead_customers')->value('id');
        $this->putJson("/api/dead-customers/{$id}/status", ['status' => 'lost'])->assertOk();
        $this->assertNotNull(DB::table('dead_customers')->find($id)->resolved_at);
        $this->putJson('/api/dead-customers', $body)->assertOk();
        $this->assertSame('lost', DB::table('dead_customers')->find($id)->status);
        $this->assertSame(1, $this->getJson('/api/dead-customers')->assertOk()->json('total'));

        $this->putJson('/api/dead-customers', [...$body, 'customer_id' => $other])->assertNotFound();
    }

    public function test_follow_up_bulanan_dua_mode(): void
    {
        $lama = $this->customer('Lama', order: ['order_at' => '2026-10-10 10:00:00+07']);
        DB::table('orders')->insert([
            ['order_id' => 'X1', 'reference_no' => 'X1', 'customer_id' => $lama, 'brand' => 'amura', 'total' => 5, 'order_at' => '2026-08-01 10:00:00+07', 'cs_retention_name' => 'Agita'],
            ['order_id' => 'X2', 'reference_no' => 'X2', 'customer_id' => $lama, 'brand' => 'amura', 'total' => 5, 'order_at' => '2026-11-02 10:00:00+07', 'cs_retention_name' => 'Agita'],
        ]);
        $this->customer('Baru', order: ['order_at' => '2026-10-31 23:30:00+07']);
        $this->customer('Tua', order: ['order_at' => '2026-09-15 10:00:00+07']);
        $this->customer('Bukan', 'Agita', ['order_at' => '2026-10-15 10:00:00+07']);
        $this->actingAs($this->cs());

        $berjalan = $this->getJson('/api/follow-up-bulanan?mode=berjalan&month=2026-11&brand=amura')->assertOk();
        $this->assertSame(2, $berjalan->json('total'));
        $rows = collect($berjalan->json('rows'))->keyBy('customer_name');
        $this->assertSame('1x_beli', $rows['Baru']['tipe']);
        $this->assertSame('lama', $rows['Lama']['tipe']);
        $this->assertSame('2026-11-02 10:00:00', $rows['Lama']['closing_date']);

        $sebelumnya = $this->getJson('/api/follow-up-bulanan?mode=sebelumnya&month=2026-11&brand=amura')->assertOk();
        $this->assertSame(['Tua'], array_column($sebelumnya->json('rows'), 'customer_name'));
    }
}
