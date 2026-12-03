<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\User;
use App\Soscom\SyncRunner;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class EverproExportAndRealtimeSyncTest extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    public function test_soscom_realtime_layer_covers_last_14_days(): void
    {
        $runner = app(SyncRunner::class);
        $this->assertContains('realtime', SyncRunner::LAYERS);

        [$from, $to] = $runner->range('realtime');
        $today = now('Asia/Jakarta')->startOfDay();
        $this->assertSame($today->copy()->subDays(14)->toDateString(), $from);
        $this->assertSame($today->toDateString(), $to);
    }

    public function test_everpro_csv_export_matches_exact_everpro_format_and_v1_api_works(): void
    {
        $owner = User::create([
            'username' => 'owner_ep',
            'display_name' => 'Owner EP',
            'role' => 'owner',
            'password_hash' => bcrypt('Secret123!'),
            'must_change_password' => false,
            'is_active' => true,
        ]);

        DB::table('everpro_blasts')->insert([
            [
                'brand' => 'amura',
                'broadcast_name' => 'Dwi - Loyal Gebyar Sun Care 26/11/2026',
                'from_number' => '6285122961250',
                'to_number' => '6285694561496',
                'blast_status' => 'success',
                'reason' => null,
                'created_at_wib' => '2026-11-26 15:00:03',
            ],
            [
                'brand' => 'amura',
                'broadcast_name' => 'Asiah - Active Gebyar Gold Hemat 26/11/2026',
                'from_number' => '6285122961250',
                'to_number' => '6285283969014',
                'blast_status' => 'failed',
                'reason' => 'dropped by meta',
                'created_at_wib' => '26-11-2026 15:00:03',
            ],
            [
                'brand' => 'reglow',
                'broadcast_name' => 'Reglow Other',
                'from_number' => '6281111111',
                'to_number' => '6282222222',
                'blast_status' => 'read',
                'reason' => null,
                'created_at_wib' => '26-11-2026 15:00:03',
            ],
        ]);

        // 1. Web endpoint export CSV (Lead)
        $res = $this->actingAs($owner)->get('/api/lead/everpro/export-csv?brand=amura&start_date=2026-11-26&end_date=2026-11-30');
        $res->assertOk();
        $this->assertStringContainsString('everpro_amura_2026-11-26_2026-11-30.csv', (string) $res->headers->get('content-disposition'));

        $csv = $res->streamedContent();
        $lines = array_values(array_filter(explode("\n", trim($csv))));
        $this->assertCount(3, $lines);
        $this->assertSame('"broadcast","from","to","status","reason","msg","created_at_wib"', $lines[0]);
        $this->assertSame('"Dwi - Loyal Gebyar Sun Care 26/11/2026","6285122961250","6285694561496","success","NULL","","26-11-2026 15:00:03"', $lines[1]);
        $this->assertSame('"Asiah - Active Gebyar Gold Hemat 26/11/2026","6285122961250","6285283969014","failed","dropped by meta","","26-11-2026 15:00:03"', $lines[2]);

        // 2. External Read API v1 (untuk FT Lead Offline) — JSON & CSV
        [, $plain] = ApiToken::issue($owner, 'FT Lead Offline Sync', [ApiToken::SCOPE_SYNC_READ]);

        $this->withToken($plain)
            ->getJson('/api/v1/everpro/blasts?brand=amura&start_date=2026-11-26&end_date=2026-11-30')
            ->assertOk()
            ->assertJsonPath('count', 2)
            ->assertJsonPath('rows.0.reason', 'NULL')
            ->assertJsonPath('rows.0.created_at_wib', '26-11-2026 15:00:03');

        $v1Csv = $this->withToken($plain)
            ->get('/api/v1/everpro/blasts?brand=amura&start_date=2026-11-26&end_date=2026-11-30&format=csv')
            ->assertOk()
            ->streamedContent();
        $this->assertStringContainsString('"broadcast","from","to","status","reason","msg","created_at_wib"', $v1Csv);
    }
}
