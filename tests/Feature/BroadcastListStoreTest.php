<?php

namespace Tests\Feature;

use App\Lead\BroadcastListStore;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class BroadcastListStoreTest extends TestCase
{
    use RefreshDatabase;

    private function listWith(array $phones): int
    {
        return (new BroadcastListStore)->save([
            'brand' => 'amura', 'name' => 'Promo', 'date' => '2026-12-01', 'channel' => 'everpro',
            'members' => array_map(fn ($p) => ['phone' => $p, 'name' => null], $phones),
        ])['id'];
    }

    private function phones(int $id): array
    {
        return DB::table('broadcast_list_members')->where('list_id', $id)->orderBy('phone')->pluck('phone')->all();
    }

    public function test_normalize_members_membuang_duplikat_dan_nomor_tidak_valid(): void
    {
        $r = (new BroadcastListStore)->normalizeMembers([
            ['phone' => '0812-3456-7890', 'name' => 'A'],
            ['phone' => '+62 812 3456 7890', 'name' => 'B'],
            ['phone' => 'abc'],
        ]);

        $this->assertSame([['phone' => '6281234567890', 'name' => 'A']], $r['members']);
        $this->assertSame(1, $r['duplicates']);
        $this->assertSame(1, $r['invalid']);
    }

    public function test_add_members_melewati_nomor_yang_sudah_ada_dan_update_phone_count(): void
    {
        $id = $this->listWith(['6281111111111', '6282222222222']);

        $added = (new BroadcastListStore)->addMembers($id, [
            ['phone' => '6282222222222', 'name' => null],
            ['phone' => '6283333333333', 'name' => 'C'],
            ['phone' => '6284444444444', 'name' => null],
        ]);

        $this->assertSame(2, $added);
        $this->assertSame(4, DB::table('broadcast_lists')->where('id', $id)->value('phone_count'));
    }

    public function test_remove_phones_hanya_nomor_disebut(): void
    {
        $id = $this->listWith(['6281111111111', '6282222222222', '6283333333333']);

        $this->assertSame(1, (new BroadcastListStore)->removePhones($id, ['6282222222222']));
        $this->assertSame(2, DB::table('broadcast_lists')->where('id', $id)->value('phone_count'));
        $this->assertSame(['6281111111111', '6283333333333'], $this->phones($id));
    }

    public function test_remove_semua_nomor_list_tetap_ada(): void
    {
        $id = $this->listWith(['6281111111111', '6282222222222']);

        (new BroadcastListStore)->removePhones($id, ['6281111111111', '6282222222222']);

        $this->assertNotNull((new BroadcastListStore)->find($id));
        $this->assertSame(0, DB::table('broadcast_lists')->where('id', $id)->value('phone_count'));
    }
}
