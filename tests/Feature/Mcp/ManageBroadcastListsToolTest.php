<?php

namespace Tests\Feature\Mcp;

use App\Lead\BroadcastListStore;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Tool MCP manage_broadcast_lists: list broadcast yang sama dengan halaman Cek Broadcast. */
class ManageBroadcastListsToolTest extends TestCase
{
    use RefreshDatabase;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();
        $this->token = $this->tokenFor('fai', 'owner', [McpToken::ABILITY_READ, McpToken::ABILITY_WRITE]);
    }

    private function tokenFor(string $username, string $role, array $abilities, array $extra = []): string
    {
        $user = User::create([
            'username' => $username, 'display_name' => ucfirst($username), 'password_hash' => Hash::make('rahasia123'),
            'role' => $role, 'is_active' => true, 'must_change_password' => false, ...$extra,
        ]);
        [, $plain] = McpToken::issue($user, 'uji', $abilities);

        return $plain;
    }

    private function tool(array $args, ?string $token = null): array
    {
        return $this->withToken($token ?? $this->token)->postJson('/mcp', [
            'jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/call',
            'params' => ['name' => 'manage_broadcast_lists', 'arguments' => $args],
        ])->assertOk()->json('result');
    }

    private function body(array $result): array
    {
        $this->assertFalse($result['isError'] ?? false, $result['content'][0]['text'] ?? '');

        return json_decode($result['content'][0]['text'], true);
    }

    private function makeList(string $brand, array $phones, string $name = 'Promo', string $date = '2026-12-01'): int
    {
        return (new BroadcastListStore)->save([
            'brand' => $brand, 'name' => $name, 'date' => $date, 'channel' => 'everpro', 'source' => 'upload',
            'members' => array_map(fn ($p) => ['phone' => $p, 'name' => null], $phones),
        ])['id'];
    }

    private function phones(int $id): array
    {
        return DB::table('broadcast_list_members')->where('list_id', $id)->orderBy('phone')->pluck('phone')->all();
    }

    private function saveArgs(array $extra = []): array
    {
        return [
            'action' => 'save', 'brand' => 'amura', 'name' => 'Promo Des', 'cs_name' => 'Sari', 'date' => '2026-12-05',
            'channel' => 'kirimdev',
            'members' => [
                ['phone' => '0812-3456-7890', 'name' => 'A'], ['phone' => '+62 812 3456 7890'],
                ['phone' => '6289911112222'], ['phone' => 'abc'],
            ],
            ...$extra,
        ];
    }

    public function test_save_pratinjau_tidak_menyimpan_dan_menampilkan_ringkasan(): void
    {
        DB::table('customers')->insert(['customer_phone' => '6281234567890', 'customer_name' => 'A', 'brand' => 'amura']);
        DB::table('customers')->insert(['customer_phone' => '6289911112222', 'customer_name' => 'B', 'brand' => 'reglow']);

        $r = $this->body($this->tool($this->saveArgs()));

        $this->assertFalse($r['applied']);
        $this->assertSame(0, DB::table('broadcast_lists')->count());
        $this->assertSame(2, $r['summary']['valid']);
        $this->assertSame(1, $r['summary']['duplicates']);
        $this->assertSame(1, $r['summary']['invalid']);
        $this->assertSame(1, $r['summary']['matched_customers']);
        $this->assertFalse($r['summary']['replaced']);
    }

    public function test_save_apply_menyimpan_dengan_source_mcp(): void
    {
        $this->body($this->tool($this->saveArgs(['apply' => true])));

        $list = DB::table('broadcast_lists')->first();
        $this->assertSame('mcp', $list->source);
        $this->assertSame(2, $list->phone_count);
        $this->assertSame('kirimdev', $list->channel);
        $this->assertSame(['6281234567890', '6289911112222'], $this->phones($list->id));
    }

    public function test_save_kunci_sama_pratinjau_menyebut_akan_mengganti(): void
    {
        $this->makeList('amura', ['6281111111111', '6282222222222', '6283333333333'], 'Promo Des', '2026-12-05');

        $r = $this->body($this->tool($this->saveArgs()));

        $this->assertTrue($r['summary']['replaced']);
        $this->assertSame(3, $r['summary']['old_phone_count']);
    }

    public function test_remove_phones_format_campuran_cocok(): void
    {
        $id = $this->makeList('amura', ['6281234567890', '6285555555555']);

        $r = $this->body($this->tool(['action' => 'remove_phones', 'list_id' => $id, 'phones' => ['0812-3456-7890', '0899']]));
        $this->assertSame(1, $r['summary']['found']);
        $this->assertSame(['0899'], $r['summary']['not_found']);
        $this->assertSame(1, $r['summary']['remaining']);
        $this->assertSame(2, DB::table('broadcast_list_members')->where('list_id', $id)->count());

        $r = $this->body($this->tool(['action' => 'remove_phones', 'list_id' => $id, 'phones' => ['0812-3456-7890', '0899'], 'apply' => true]));
        $this->assertSame(1, $r['summary']['removed']);
        $this->assertSame(['6285555555555'], $this->phones($id));
    }

    public function test_remove_phones_semua_list_tetap_ada(): void
    {
        $id = $this->makeList('amura', ['6281234567890', '6285555555555']);

        $this->body($this->tool(['action' => 'remove_phones', 'list_id' => $id, 'phones' => ['081234567890', '85555555555'], 'apply' => true]));

        $this->assertSame(0, DB::table('broadcast_lists')->where('id', $id)->value('phone_count'));
        $this->assertSame([], $this->phones($id));
    }

    public function test_add_phones_melewati_yang_sudah_ada(): void
    {
        $id = $this->makeList('amura', ['6281234567890']);

        $r = $this->body($this->tool(['action' => 'add_phones', 'list_id' => $id, 'members' => [['phone' => '081234567890'], ['phone' => '085555555555', 'name' => 'B']]]));
        $this->assertSame(1, $r['summary']['new']);
        $this->assertSame(1, $r['summary']['already_in_list']);
        $this->assertSame(1, DB::table('broadcast_list_members')->where('list_id', $id)->count());

        $r = $this->body($this->tool(['action' => 'add_phones', 'list_id' => $id, 'members' => [['phone' => '081234567890'], ['phone' => '085555555555', 'name' => 'B']], 'apply' => true]));
        $this->assertSame(1, $r['summary']['added']);
        $this->assertSame(2, DB::table('broadcast_lists')->where('id', $id)->value('phone_count'));
    }

    public function test_update_bentrok_kunci_ditolak(): void
    {
        $a = $this->makeList('amura', ['6281111111111'], 'Promo', '2026-12-01');
        $this->makeList('amura', ['6282222222222'], 'Promo', '2026-12-02');

        $r = $this->tool(['action' => 'update', 'list_id' => $a, 'date' => '2026-12-02', 'apply' => true]);

        $this->assertTrue($r['isError'] ?? false);
        $this->assertStringContainsString('sudah ada', $r['content'][0]['text']);
        $this->assertSame('2026-12-01', DB::table('broadcast_lists')->where('id', $a)->value('broadcast_date'));
    }

    public function test_update_mengubah_info(): void
    {
        $a = $this->makeList('amura', ['6281111111111']);

        $this->body($this->tool(['action' => 'update', 'list_id' => $a, 'cs_name' => 'Rina', 'channel' => 'kirimdev', 'apply' => true]));

        $row = DB::table('broadcast_lists')->find($a);
        $this->assertSame('Rina', $row->cs_name);
        $this->assertSame('kirimdev', $row->channel);
    }

    public function test_admin_brand_lain_ditolak(): void
    {
        $admin = $this->tokenFor('lead_reglow', 'admin', [McpToken::ABILITY_READ, McpToken::ABILITY_TODO], ['brand_scope' => 'reglow']);
        $amura = $this->makeList('amura', ['6281111111111', '6282222222222']);
        $reglow = $this->makeList('reglow', ['6283333333333']);

        $r = $this->tool($this->saveArgs(['apply' => true]), $admin);
        $this->assertTrue($r['isError'] ?? false);
        $this->assertStringContainsString('hanya boleh menulis di brand reglow', $r['content'][0]['text']);

        foreach ([
            ['action' => 'remove_phones', 'list_id' => $amura, 'phones' => ['6281111111111']],
            ['action' => 'update', 'list_id' => $amura, 'cs_name' => 'X'],
            ['action' => 'delete', 'list_id' => $amura],
        ] as $args) {
            $r = $this->tool([...$args, 'apply' => true], $admin);
            $this->assertTrue($r['isError'] ?? false, $args['action']);
            $this->assertStringContainsString('hanya boleh menulis di brand reglow', $r['content'][0]['text']);
        }
        $this->assertSame(2, DB::table('broadcast_lists')->count());
        $this->assertSame(2, DB::table('broadcast_list_members')->where('list_id', $amura)->count());
        $this->assertNull(DB::table('broadcast_lists')->where('id', $amura)->value('cs_name'));

        $r = $this->body($this->tool(['action' => 'list'], $admin));
        $this->assertSame([$reglow], array_column($r['lists'], 'id'));
    }

    public function test_owner_mcp_write_bisa_memakai_tool(): void
    {
        $id = $this->makeList('reglow', ['6283333333333'], 'Flash', '2026-12-03');

        $r = $this->body($this->tool(['action' => 'list', 'brand' => 'reglow', 'name' => 'flas']));
        $this->assertSame($id, $r['lists'][0]['id']);
        $this->assertSame(1, $r['lists'][0]['phone_count']);

        $this->body($this->tool(['action' => 'delete', 'list_id' => $id, 'apply' => true]));
        $this->assertSame(0, DB::table('broadcast_lists')->count());
    }

    public function test_list_id_tidak_ada_error(): void
    {
        $r = $this->tool(['action' => 'remove_phones', 'list_id' => 999, 'phones' => ['0812']]);

        $this->assertTrue($r['isError'] ?? false);
        $this->assertStringContainsString('tidak ditemukan', $r['content'][0]['text']);
    }

    public function test_update_nama_kosong_ditolak(): void
    {
        $a = $this->makeList('amura', ['6281111111111']);

        $r = $this->tool(['action' => 'update', 'list_id' => $a, 'name' => '   ', 'apply' => true]);

        $this->assertTrue($r['isError'] ?? false);
        $this->assertStringContainsString('name', $r['content'][0]['text']);
        $this->assertSame('Promo', DB::table('broadcast_lists')->where('id', $a)->value('name'));
    }

    public function test_update_cs_name_kosong_mengosongkan(): void
    {
        $a = $this->makeList('amura', ['6281111111111']);
        DB::table('broadcast_lists')->where('id', $a)->update(['cs_name' => 'Sari']);

        $this->body($this->tool(['action' => 'update', 'list_id' => $a, 'cs_name' => '', 'apply' => true]));

        $this->assertNull(DB::table('broadcast_lists')->where('id', $a)->value('cs_name'));
    }

    public function test_update_bentrok_saat_simpan_pesan_rapi(): void
    {
        $a = $this->makeList('amura', ['6281111111111'], 'Promo', '2026-12-01');
        $this->makeList('amura', ['6282222222222'], 'Promo', '2026-12-02');
        // Simulasi balapan: cek kunci tidak melihat list lain (baru dibuat setelah cek).
        $this->app->bind(BroadcastListStore::class, fn () => new class extends BroadcastListStore
        {
            public function findByKey(string $brand, string $name, string $date): ?object
            {
                return null;
            }
        });

        $r = $this->tool(['action' => 'update', 'list_id' => $a, 'date' => '2026-12-02', 'apply' => true]);

        $this->assertTrue($r['isError'] ?? false);
        $this->assertStringContainsString('sudah ada', $r['content'][0]['text']);
        $this->assertSame('2026-12-01', DB::table('broadcast_lists')->where('id', $a)->value('broadcast_date'));
    }

    public function test_pratinjau_memakai_jumlah_nomor_aktual(): void
    {
        $a = $this->makeList('amura', ['6281111111111', '6282222222222']);
        DB::table('broadcast_lists')->where('id', $a)->update(['phone_count' => 99]);

        $rm = $this->body($this->tool(['action' => 'remove_phones', 'list_id' => $a, 'phones' => ['081111111111']]));
        $add = $this->body($this->tool(['action' => 'add_phones', 'list_id' => $a, 'members' => [['phone' => '083333333333']]]));

        $this->assertSame(1, $rm['summary']['remaining']);
        $this->assertSame(3, $add['summary']['phone_count_after']);
    }

    public function test_save_members_boleh_berupa_teks(): void
    {
        $r = $this->body($this->tool($this->saveArgs(['members' => ['0812-3456-7890', '6289911112222', ['x']]])));

        $this->assertSame(2, $r['summary']['valid']);
        $this->assertSame(1, $r['summary']['invalid']);
    }

    public function test_save_nama_dirapikan_sama_dengan_list_lama(): void
    {
        $this->makeList('amura', ['6281111111111'], 'Promo', '2026-12-01');

        $r = $this->body($this->tool($this->saveArgs(['name' => ' Promo ', 'date' => '2026-12-01'])));

        $this->assertTrue($r['summary']['replaced']);
        $this->assertSame('Promo', $r['changes'][0]['name']);
    }

    public function test_list_tanggal_tidak_valid_ditolak(): void
    {
        $r = $this->tool(['action' => 'list', 'date_from' => 'kemarin']);

        $this->assertTrue($r['isError'] ?? false);
        $this->assertStringContainsString('date from', $r['content'][0]['text']);
        $this->assertStringNotContainsString('SQLSTATE', $r['content'][0]['text']);
    }
}
