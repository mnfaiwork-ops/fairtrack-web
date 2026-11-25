<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CsSegmentApiTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $username, string $name, string $role = 'cs'): User
    {
        return User::create([
            'username' => $username, 'display_name' => $name, 'role' => $role,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    /** Pelanggan dengan satu order selesai milik CS retensi $cs. */
    private function customer(string $cs, array $fields = [], array $order = []): int
    {
        static $n = 0;
        $n++;
        $id = DB::table('customers')->insertGetId([
            'customer_name' => "C{$n}", 'customer_phone' => "0812{$n}", 'brand' => 'amura',
            'total_orders' => 1, 'total_spend' => 100000, ...$fields,
        ]);
        DB::table('orders')->insert([
            'order_id' => "S{$n}", 'reference_no' => "SR{$n}", 'customer_id' => $id, 'brand' => $fields['brand'] ?? 'amura',
            'total' => 100000, 'status_order' => 'completed', 'status_fulfillment' => 'complete',
            'order_at' => '2026-11-03 10:00:00+07', 'complete_date' => '2026-11-06 10:00:00+07',
            'product_summary' => '1 Serum Amura', 'cs_retention_name' => $cs, ...$order,
        ]);

        return $id;
    }

    /** Ganti akun di tengah test: sesi menyimpan hash password akun sebelumnya dan akan ditolak. */
    private function switchTo(User $user): void
    {
        $this->flushSession();
        Auth::forgetGuards();
        $this->actingAs($user);
    }

    private function preview(array $conditions, string $logic = 'AND', ?string $brand = null): array
    {
        return $this->postJson('/api/cs/segments/preview', ['conditions' => $conditions, 'logic' => $logic, 'brand' => $brand])
            ->assertOk()->json('rows');
    }

    private function cond(string $field, string $operator, mixed $value): array
    {
        return ['id' => uniqid(), 'field' => $field, 'operator' => $operator, 'value' => $value];
    }

    public function test_tanpa_login_ditolak(): void
    {
        $this->getJson('/api/cs/segments/counts')->assertUnauthorized();
        $this->postJson('/api/cs/segments/preview', ['conditions' => [], 'logic' => 'AND'])->assertUnauthorized();
        $this->getJson('/api/cs/saved-segments')->assertUnauthorized();
    }

    public function test_ringkasan_dan_drilldown_hanya_pelanggan_milik_cs(): void
    {
        $this->customer('Nurul', ['rfm_segment' => 'loyal', 'total_spend' => 300000]);
        $this->customer('Nurul', ['rfm_segment' => 'loyal', 'total_spend' => 100000, 'brand' => 'reglow']);
        $this->customer('Nurul');
        $this->customer('Agita', ['rfm_segment' => 'loyal', 'total_spend' => 9000000]);
        $this->actingAs($this->user('nurul', 'Nurul'));

        $rows = collect($this->getJson('/api/cs/segments/counts')->assertOk()->json('rows'))->keyBy('rfm_segment');
        $this->assertSame(2, $rows['loyal']['c']);
        $this->assertEquals(200000, $rows['loyal']['avg_spend']);
        $this->assertSame(1, collect($this->getJson('/api/cs/segments/counts')->json('rows'))->firstWhere('rfm_segment', null)['c']);
        $this->assertCount(1, $this->getJson('/api/cs/segments/counts?brand=reglow')->json('rows'));

        $loyal = $this->getJson('/api/cs/segments/customers?segment=loyal')->assertOk()->json('rows');
        $this->assertSame([300000, 100000], array_map(fn ($r) => (int) $r['total_spend'], $loyal));
        $this->assertCount(1, $this->getJson('/api/cs/segments/customers?segment=unsegmented')->json('rows'));
        $this->assertCount(1, $this->getJson('/api/cs/segments/customers?segment=loyal&brand=reglow')->json('rows'));
    }

    public function test_cs_lain_dan_admin_tidak_melihat_pelanggan_cs_ini(): void
    {
        $this->customer('Nurul', ['rfm_segment' => 'loyal']);
        $this->actingAs($this->user('agita', 'Agita'));
        $this->assertSame([], $this->getJson('/api/cs/segments/counts')->json('rows'));
        $this->assertSame([], $this->preview([]));

        $this->switchTo($this->user('fai', 'Fai', 'admin'));
        $this->assertSame([], $this->preview([]));
    }

    public function test_builder_menerjemahkan_kondisi_dan_tetap_dalam_scope(): void
    {
        $jakarta = $this->customer('Nurul', ['rfm_segment' => 'loyal', 'total_spend' => 500000, 'customer_district' => 'DKI Jakarta, Jakarta Selatan']);
        $bandung = $this->customer('Nurul', ['rfm_segment' => 'at_risk', 'total_spend' => 50000, 'customer_district' => 'Jawa Barat, Bandung'], ['product_summary' => '2 Toner Amura']);
        $this->customer('Agita', ['rfm_segment' => 'loyal', 'total_spend' => 900000, 'customer_district' => 'DKI Jakarta, Jakarta Barat']);
        $this->actingAs($this->user('nurul', 'Nurul'));

        $ids = fn (array $rows) => array_column($rows, 'id');
        $this->assertSame([$jakarta, $bandung], $ids($this->preview([])));
        $this->assertSame([$jakarta], $ids($this->preview([$this->cond('rfm_segment', 'in', ['loyal'])])));
        $this->assertSame([], $ids($this->preview([$this->cond('rfm_segment', 'in', [])])));
        $this->assertSame([$jakarta], $ids($this->preview([$this->cond('provinsi', 'eq', 'dki')])));
        $this->assertSame([$bandung], $ids($this->preview([$this->cond('kota', 'eq', 'bandung')])));
        $this->assertSame([$bandung], $ids($this->preview([$this->cond('sku_bought', 'contains', ['toner'])])));
        $this->assertSame([$jakarta], $ids($this->preview([$this->cond('sku_not_bought', 'contains', ['Toner'])])));
        $this->assertSame([$jakarta, $bandung], $ids($this->preview([
            $this->cond('min_spend', 'gte', 400000), $this->cond('kota', 'eq', 'Bandung'),
        ], 'OR')));
        $this->assertSame([], $ids($this->preview([
            $this->cond('min_spend', 'gte', 400000), $this->cond('kota', 'eq', 'Bandung'),
        ])));
        $this->assertSame([$bandung], $ids($this->preview([$this->cond('product_bought_period', 'between', ['product' => ['Toner'], 'from' => '2026-11-06', 'to' => '2026-11-06'])])));
        $this->assertSame([], $ids($this->preview([$this->cond('product_bought_period', 'between', ['product' => ['Toner'], 'from' => '2026-11-07', 'to' => null])])));
        $this->postJson('/api/cs/segments/preview', ['conditions' => [], 'logic' => 'XOR'])->assertUnprocessable();
    }

    /** Semua field builder FT CS harus menghasilkan SQL Postgres yang sah. */
    public function test_semua_field_builder_bisa_dijalankan(): void
    {
        $this->customer('Nurul', ['last_order_at' => now()->subDays(3), 'last_followup_at' => now()->subDays(40)]);
        $this->actingAs($this->user('nurul', 'Nurul'));
        $cases = [
            ['brand_bought', 'eq', 'amura'], ['brand_not_bought', 'eq', 'reglow'], ['product_bought', 'contains', 'Serum'],
            ['product_bought_period', 'between', ['product' => [], 'from' => '', 'to' => '']], ['sku_bought', 'contains', ['Serum', '']],
            ['sku_not_bought', 'contains', []], ['period_last_order', 'dalam_x_hari', ['days' => 7]],
            ['period_last_order', 'lebih_dari_x_hari', ['days' => 7]], ['period_last_order', 'antara', ['from' => '2026-01-01', 'to' => '2030-01-01']],
            ['min_orders', 'gte', 1], ['min_spend', 'gte', '100000'], ['rfm_segment', 'in', ['loyal']], ['rfm_r', 'gte', 3],
            ['rfm_f', 'lte', 2], ['rfm_m', 'between', ['from' => 1, 'to' => 5]], ['kota', 'contains', 'Bandung'],
            ['provinsi', 'starts_with', 'Jawa'], ['has_onboarding', 'eq', true], ['has_return_alert', 'eq', true],
            ['blasted_everpro', 'eq', true], ['last_followup_days', 'lebih_dari', 30], ['last_followup_days', 'kurang_dari', 30],
            ['last_followup_days', 'belum_pernah', null], ['last_closing_days', 'lebih_dari', 30], ['last_closing_days', 'belum_pernah', null],
            ['blasted_not_closing', 'dalam_x_hari', 30], ['contacted_not_closing', 'dalam_x_hari', 30],
            ['blasted_no_order_window', 'eq', ['days' => 3, 'window_days' => 7]], ['closing_status', 'eq', 'sudah'],
            ['closing_status', 'eq', 'belum'], ['tidak_dikenal', 'eq', 'x'],
        ];
        $expect = [
            'period_last_order:dalam_x_hari' => 1, 'period_last_order:lebih_dari_x_hari' => 0, 'last_followup_days:lebih_dari' => 1,
            'last_followup_days:kurang_dari' => 0, 'last_followup_days:belum_pernah' => 0, 'closing_status:belum' => 1, 'closing_status:sudah' => 0,
        ];
        foreach ($cases as [$field, $op, $value]) {
            $rows = $this->preview([$this->cond($field, $op, $value)]);
            if (isset($expect["{$field}:{$op}"])) {
                $this->assertCount($expect["{$field}:{$op}"], $rows, "{$field}:{$op}");
            }
        }
    }

    public function test_status_closing_dan_blast_tanpa_order(): void
    {
        $closed = $this->customer('Nurul');
        $open = $this->customer('Nurul');
        $user = $this->user('nurul', 'Nurul');
        // Follow up 4 Nov, order selesai 6 Nov: sudah closing. Pelanggan kedua di-follow up sesudah ordernya.
        DB::table('daily_tracker')->insert([
            ['customer_id' => $closed, 'user_id' => $user->id, 'cs_name' => 'Nurul', 'customer_name' => 'C', 'status' => 'sudah', 'track_date' => '2026-11-04', 'created_at' => '2026-11-04 10:00:00+07'],
            ['customer_id' => $open, 'user_id' => $user->id, 'cs_name' => 'Nurul', 'customer_name' => 'C', 'status' => 'sudah', 'track_date' => '2026-11-08', 'created_at' => '2026-11-08 10:00:00+07'],
        ]);
        // Jendela 5 hari: order 3 Nov masuk jendela blast 1 Nov, tapi tidak masuk jendela blast 20 Okt.
        DB::table('everpro_blasts')->insert([
            ['customer_id' => $closed, 'blast_status' => 'delivered', 'created_at_wib' => '20-10-2026 09:00:00'],
            ['customer_id' => $open, 'blast_status' => 'read', 'created_at_wib' => '01-11-2026 09:00:00'],
        ]);
        $this->actingAs($user);

        $ids = fn (array $rows) => array_column($rows, 'id');
        $this->assertSame([$closed], $ids($this->preview([$this->cond('closing_status', 'eq', 'sudah')])));
        $this->assertSame([$open], $ids($this->preview([$this->cond('closing_status', 'eq', 'belum')])));
        $this->assertSame([$closed], $ids($this->preview([$this->cond('blasted_no_order_window', 'eq', ['days' => 1, 'window_days' => 5])])));
    }

    public function test_pilihan_kondisi_dari_data_milik_cs(): void
    {
        $this->customer('Nurul', ['customer_district' => 'Jawa Barat, Bandung'], ['product_summary' => '1 Serum Amura, 2 Toner Amura']);
        $this->customer('Agita', ['customer_district' => 'Bali, Denpasar'], ['product_summary' => '1 Krim Rahasia']);
        $this->actingAs($this->user('nurul', 'Nurul'));

        $this->getJson('/api/cs/segments/options')->assertOk()->assertExactJson([
            'provinces' => ['Jawa Barat'], 'cities' => ['Bandung'], 'products' => ['Serum Amura', 'Toner Amura'],
        ]);
    }

    public function test_segmen_tersimpan_milik_akun_sendiri(): void
    {
        $nurul = $this->user('nurul', 'Nurul');
        $agita = $this->user('agita', 'Agita');
        $json = json_encode(['logic' => 'AND', 'conditions' => []]);

        $this->actingAs($nurul);
        $id = $this->postJson('/api/cs/saved-segments', ['name' => 'Loyal Bandung', 'description' => '', 'conditions_json' => $json, 'brand' => 'amura'])
            ->assertCreated()->json('id');
        $this->postJson('/api/cs/saved-segments', ['name' => 'x', 'conditions_json' => 'bukan json'])->assertUnprocessable();
        $saved = $this->getJson('/api/cs/saved-segments')->assertOk()->json('rows');
        $this->assertSame(['Loyal Bandung', null, 'amura'], [$saved[0]['name'], $saved[0]['description'], $saved[0]['brand']]);

        $this->switchTo($agita);
        $this->assertSame([], $this->getJson('/api/cs/saved-segments')->json('rows'));
        $this->deleteJson("/api/cs/saved-segments/{$id}")->assertOk();
        $this->postJson("/api/cs/saved-segments/{$id}/touch")->assertOk();
        $this->assertDatabaseHas('cs_saved_segments', ['id' => $id, 'updated_at' => null]);

        $this->switchTo($nurul);
        $this->postJson("/api/cs/saved-segments/{$id}/touch")->assertOk();
        $this->assertNotNull(DB::table('cs_saved_segments')->where('id', $id)->value('updated_at'));
        $this->deleteJson("/api/cs/saved-segments/{$id}")->assertOk();
        $this->assertDatabaseMissing('cs_saved_segments', ['id' => $id]);
    }
}
