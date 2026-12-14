<?php

namespace Tests\Feature;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\ManageCpScriptsTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Naskah CP1/CP2 Onboarding dan Follow Up (khusus web, T16). */
class CpScriptApiTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        // Beberapa test lain mengosongkan semua tabel; isi ulang contoh naskah dari migration.
        if (DB::table('cp_scripts')->count() === 0) {
            (require database_path('migrations/2026_12_14_000001_create_cp_scripts_table.php'))->seed();
        }
    }

    private function user(string $name, string $role, array $extra = []): User
    {
        return User::create([
            'username' => strtolower(str_replace(' ', '', $name)), 'display_name' => $name, 'role' => $role,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true, 'must_change_password' => false, ...$extra,
        ]);
    }

    private function order(array $o = []): int
    {
        static $n = 0;
        $n++;
        $customer = $o['customer_id'] ?? DB::table('customers')->insertGetId(['customer_name' => "C{$n}", 'customer_phone' => "08{$n}", 'brand' => 'amura']);

        return DB::table('orders')->insertGetId([
            'order_id' => "CP{$n}", 'reference_no' => "CPR{$n}", 'customer_id' => $customer, 'brand' => 'amura',
            'order_at' => '2026-11-02 10:00:00+07', 'total' => 100000, 'cs_retention_name' => 'Siti Asiah', ...$o,
        ]);
    }

    private function row(string $table, int $orderId, int $stage): int
    {
        return DB::table($table)->insertGetId([
            'order_id' => $orderId, 'customer_id' => DB::table('orders')->where('id', $orderId)->value('customer_id'),
            'stage' => $stage, 'scheduled_date' => now('Asia/Jakarta')->toDateString(),
        ]);
    }

    public function test_cs_mendapat_naskah_aktif_jalurnya_dan_nama_pendek(): void
    {
        $res = $this->actingAs($this->user('Siti Asiah', 'cs'))
            ->getJson('/api/schedules/follow_ups/scripts?brand=reglow')->assertOk();

        $this->assertSame('Asiah', $res->json('cs_name'));
        // Reglow Follow Up CP2-B nonaktif di contoh awal, jadi tidak dikirim ke CS.
        $this->assertSame(['CP2-A'], array_column($res->json('scripts'), 'code'));
    }

    public function test_peta_produk_untuk_penanda_produk(): void
    {
        DB::table('sku_prices')->insert([
            ['brand' => 'amura', 'sku' => 'AM-NG-20', 'product_name' => 'Night Gel Lama', 'end_user_price' => 1, 'is_gift' => false, 'valid_from' => '2026-01-01'],
            ['brand' => 'amura', 'sku' => 'AM-NG-20', 'product_name' => 'Night Gel', 'end_user_price' => 1, 'is_gift' => false, 'valid_from' => '2026-06-01'],
            ['brand' => 'amura', 'sku' => 'TAS', 'product_name' => 'Tas', 'end_user_price' => 0, 'is_gift' => true, 'valid_from' => '2026-01-01'],
            ['brand' => 'amura', 'sku' => 'AM-DSP-10', 'product_name' => null, 'end_user_price' => 1, 'is_gift' => false, 'valid_from' => '2026-01-01'],
        ]);

        $res = $this->actingAs($this->user('Siti Asiah', 'cs'))
            ->getJson('/api/schedules/onboarding/scripts?brand=amura')->assertOk();

        // Versi terbaru menang, gift jadi '', SKU tanpa nama tidak dikirim.
        $this->assertSame(['am-ng-20' => 'Night Gel', 'tas' => ''], $res->json('products'));
    }

    public function test_tandai_selesai_mencatat_naskah_hanya_di_cp1_cp2(): void
    {
        $cs = $this->user('Siti Asiah', 'cs');
        $cp1 = $this->row('onboarding', $o1 = $this->order(), 0);
        $dup = $this->row('onboarding', $o1, 0);
        $cp4 = $this->row('onboarding', $this->order(), 35);
        $none = $this->row('onboarding', $this->order(), 15);

        $this->actingAs($cs)->postJson('/api/schedules/onboarding/done', [
            'ids' => [$cp1, $cp4, $none], 'channel' => 'organic_wa', 'status' => 'konsultasi', 'note' => null,
            'script_codes' => [$cp1 => 'CP1-B', $cp4 => 'CP1-A'],
        ])->assertOk();

        $this->assertSame('CP1-B', DB::table('onboarding')->where('id', $cp1)->value('script_code'));
        $this->assertSame('CP1-B', DB::table('onboarding')->where('id', $dup)->value('script_code'));
        $this->assertNull(DB::table('onboarding')->where('id', $cp4)->value('script_code'));
        $this->assertNull(DB::table('onboarding')->where('id', $none)->value('script_code'));
    }

    public function test_lead_simpan_naskah_tolak_penanda_asing_dan_hitung_efektivitas(): void
    {
        $lead = $this->user('Lead Satu', 'admin');
        $this->actingAs($lead);

        $this->putJson('/api/lead/cp-scripts', [
            'brand' => 'amura', 'jalur' => 'onboarding', 'stage' => 0,
            'scripts' => [['code' => 'CP1-C', 'angle' => 'Baru', 'body' => 'Halo [nama], [ongkir]', 'active' => true]],
        ])->assertStatus(422);

        $res = $this->putJson('/api/lead/cp-scripts', [
            'brand' => 'amura', 'jalur' => 'onboarding', 'stage' => 0,
            'scripts' => [
                ['code' => 'CP1-A', 'angle' => 'Kabar resi', 'body' => 'Halo Kak [nama], resi [resi].', 'active' => true, 'sort' => 0],
                ['code' => 'cp1-c', 'angle' => 'Baru', 'body' => 'Halo Kak [nama] dari [cs].', 'active' => false, 'sort' => 2],
            ],
        ])->assertOk();
        $this->assertSame(['CP1-C'], $res->json('created'));
        $this->assertSame(['CP1-A'], $res->json('updated'));
        $this->assertSame('Halo Kak [nama], resi [resi].', DB::table('cp_scripts')->where(['brand' => 'amura', 'jalur' => 'onboarding', 'stage' => 0, 'code' => 'CP1-A'])->value('body'));
        $this->assertSame(3, DB::table('cp_scripts')->where(['brand' => 'amura', 'jalur' => 'onboarding', 'stage' => 0])->count());

        // Efektivitas: A closing + repeat, A tidak respon, tanpa naskah konsultasi. Baris kembar dihitung sekali.
        $done = fn (int $id, string $status, ?string $code) => DB::table('onboarding')->where('order_id', DB::table('onboarding')->where('id', $id)->value('order_id'))
            ->update(['status' => 'sudah', 'contact_status' => $status, 'script_code' => $code, 'completed_at' => now()]);
        $a1 = $this->row('onboarding', $o1 = $this->order(), 0);
        $this->row('onboarding', $o1, 0);
        $a2 = $this->row('onboarding', $this->order(), 0);
        $n1 = $this->row('onboarding', $this->order(), 0);
        $done($a1, 'closing', 'CP1-A');
        $done($a2, 'tidak_respon', 'CP1-A');
        $done($n1, 'konsultasi', null);
        $this->order(['customer_id' => DB::table('orders')->where('id', $o1)->value('customer_id'), 'order_at' => now()->addDays(3)]);

        $eff = $this->getJson('/api/lead/cp-scripts/effectiveness?brand=amura&jalur=onboarding&stage=0')->assertOk()->json('rows');
        $byCode = collect($eff)->keyBy(fn ($r) => $r['code'] ?? '-');
        $this->assertSame(['code' => 'CP1-A', 'dipakai' => 2, 'dibalas' => 1, 'closing' => 1, 'repeat' => 1], $byCode['CP1-A']);
        $this->assertSame(['code' => null, 'dipakai' => 1, 'dibalas' => 1, 'closing' => 0, 'repeat' => 0], $byCode['-']);
    }

    public function test_cs_tidak_bisa_membuka_endpoint_lead(): void
    {
        $this->actingAs($this->user('Siti Asiah', 'cs'))->getJson('/api/lead/cp-scripts?brand=amura')->assertForbidden();
    }

    public function test_mcp_pratinjau_lalu_apply_dan_brand_scope(): void
    {
        $owner = $this->user('Owner', 'owner');
        $args = [
            'action' => 'upsert', 'brand' => 'reglow', 'jalur' => 'onboarding', 'stage' => 15,
            'scripts' => [['code' => 'CP2-A', 'angle' => 'Tanya hasil', 'body' => 'Halo Kak [nama], gimana [produk]-nya?']],
        ];
        $call = function (User $u, array $a) {
            $r = FairTrackServer::actingAs($u)->tool(ManageCpScriptsTool::class, $a);
            $raw = (new \ReflectionProperty($r, 'response'))->getValue($r)->toArray();

            return [$r, $raw];
        };

        [$r, $raw] = $call($owner, $args);
        $r->assertOk()->assertHasNoErrors();
        $this->assertFalse(json_decode($raw['result']['content'][0]['text'], true)['applied']);
        $this->assertSame(0, DB::table('cp_scripts')->where(['brand' => 'reglow', 'stage' => 15, 'jalur' => 'onboarding'])->count());

        [$r] = $call($owner, [...$args, 'apply' => true]);
        $r->assertOk()->assertHasNoErrors();
        $this->assertSame(1, DB::table('cp_scripts')->where(['brand' => 'reglow', 'stage' => 15, 'jalur' => 'onboarding'])->count());

        $scoped = $this->user('Lead Amura', 'admin', ['brand_scope' => 'amura']);
        [$r] = $call($scoped, [...$args, 'apply' => true]);
        $r->assertHasErrors();
    }
}
