<?php

namespace Tests\Feature;

use App\Models\McpToken;
use App\Models\User;
use App\Support\ForecastEngine;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ForecastEngineAndMcpTest extends TestCase
{
    use DatabaseTruncation;

    protected function tearDown(): void
    {
        $this->truncateDatabaseTables();
        parent::tearDown();
    }

    private function makeHistoryMonth(string $ym, float $perWorkday, float $mondayBoost = 1.0): array
    {
        $daily = [];
        foreach (ForecastEngine::workdaysOf($ym) as $d) {
            $dow = ForecastEngine::dayOfWeekOf($ym, $d);
            $daily[] = [
                'day' => $d,
                'gmv' => $dow === 1 ? $perWorkday * $mondayBoost : $perWorkday,
            ];
        }

        return ['yearMonth' => $ym, 'daily' => $daily];
    }

    public function test_hybrid_forecast_works_from_workday_one_and_uses_monday_weight(): void
    {
        $hist = [
            $this->makeHistoryMonth('2026-07', 100_000, 1.5),
            $this->makeHistoryMonth('2026-08', 100_000, 1.5),
            $this->makeHistoryMonth('2026-09', 100_000, 1.5),
        ];

        $res = ForecastEngine::buildHybrid('2026-10', [['day' => 1, 'gmv' => 100_000]], $hist, 1, 3_000_000);

        $this->assertTrue($res['ok']);
        $this->assertSame('hybrid', $res['method']);
        $this->assertSame(27, $res['days_in_month']);
        $this->assertSame(26, $res['days_remaining']);
        $this->assertSame(['2026-07', '2026-08', '2026-09'], $res['history_months_used']);
        $this->assertGreaterThan($res['dow_weights']['selasa'], $res['dow_weights']['senin']);
        $this->assertGreaterThan($res['current_gmv'], $res['projected_eom_gmv']);
        $this->assertGreaterThanOrEqual($res['projected_range_low'], $res['projected_eom_gmv']);
        $this->assertLessThanOrEqual($res['projected_range_high'], $res['projected_eom_gmv']);
    }

    public function test_hybrid_forecast_falls_back_to_linear_when_no_history(): void
    {
        $daily = [
            ['day' => 1, 'gmv' => 100_000],
            ['day' => 2, 'gmv' => 100_000],
            ['day' => 3, 'gmv' => 100_000],
        ];
        $res = ForecastEngine::buildHybrid('2026-10', $daily, [], 3, 2_700_000);

        $this->assertTrue($res['ok']);
        $this->assertSame('linear', $res['method']);
        $this->assertSame(2_700_000.0, $res['projected_eom_gmv']);
        $this->assertStringContainsString('Belum ada data bulan sebelumnya', $res['fallback_note']);
    }

    public function test_mcp_get_forecast_returns_hybrid_and_cs_breakdown(): void
    {
        $admin = User::create([
            'username' => 'lead_fc',
            'display_name' => 'Lead Forecast',
            'role' => 'admin',
            'password_hash' => Hash::make('Secret123!'),
            'is_active' => true,
        ]);
        [, $plain] = McpToken::issue($admin, 'Test Forecast', [McpToken::ABILITY_READ]);

        // Seed 3 historical months (2026-07..2026-09) + 3 days in 2026-10
        $rows = [];
        $idx = 1;
        foreach (['2026-07', '2026-08', '2026-09'] as $ym) {
            foreach (ForecastEngine::workdaysOf($ym) as $d) {
                $rows[] = [
                    'brand' => 'amura',
                    'order_id' => sprintf('ORD-%s-%02d-%d', $ym, $d, $idx++),
                    'order_at' => sprintf('%s-%02d 10:00:00', $ym, $d),
                    'status_order' => 'completed',
                    'status_fulfillment' => 'delivered',
                    'cs_retention_name' => 'Nadia',
                    'finance_value' => 100_000,
                    'product_price' => 100_000,
                ];
            }
        }
        foreach ([1, 2, 3] as $d) {
            $rows[] = [
                'brand' => 'amura',
                'order_id' => sprintf('ORD-2026-10-%02d-%d', $d, $idx++),
                'order_at' => sprintf('2026-10-%02d 10:00:00', $d),
                'status_order' => 'completed',
                'status_fulfillment' => 'delivered',
                'cs_retention_name' => 'Nadia',
                'finance_value' => 120_000,
                'product_price' => 120_000,
            ];
        }
        DB::table('orders')->insert($rows);
        DB::table('gmv_targets')->insert([
            'brand' => 'amura',
            'month' => '2026-10',
            'amount' => 3_000_000,
        ]);
        DB::table('cs_targets')->insert([
            'brand' => 'amura',
            'month' => '2026-10',
            'cs_name' => 'Nadia',
            'amount' => 3_000_000,
        ]);

        Carbon::setTestNow(Carbon::create(2026, 10, 3, 12, 0, 0, 'Asia/Jakarta'));
        try {
            $res = $this->withToken($plain)
                ->withHeaders(['Accept' => 'application/json, text/event-stream'])
                ->postJson('/mcp', [
                    'jsonrpc' => '2.0',
                    'id' => 1,
                    'method' => 'tools/call',
                    'params' => [
                        'name' => 'get_forecast',
                        'arguments' => [
                            'brand' => 'amura',
                            'month' => '2026-10',
                            'method' => 'hybrid',
                        ],
                    ],
                ]);

            $res->assertOk();
            $this->assertFalse((bool) $res->json('result.isError'));
            $body = json_decode((string) $res->json('result.content.0.text'), true);

            $this->assertSame('amura', $body['brand']);
            $this->assertSame('2026-10', $body['month']);
            $this->assertTrue($body['forecast']['ok']);
            $this->assertSame('hybrid', $body['forecast']['method']);
            $this->assertSame(3, $body['forecast']['days_elapsed']);
            $this->assertSame(27, $body['forecast']['days_in_month']);
            $this->assertSame(['2026-07', '2026-08', '2026-09'], $body['forecast']['history_months_used']);
            $this->assertCount(1, $body['cs_forecast']);
            $this->assertSame('Nadia', $body['cs_forecast'][0]['cs']);
            $this->assertSame(360_000.0, (float) $body['cs_forecast'][0]['current_gmv']);

            // Also verify linear method via MCP
            $resLin = $this->withToken($plain)
                ->withHeaders(['Accept' => 'application/json, text/event-stream'])
                ->postJson('/mcp', [
                    'jsonrpc' => '2.0',
                    'id' => 2,
                    'method' => 'tools/call',
                    'params' => [
                        'name' => 'get_forecast',
                        'arguments' => [
                            'brand' => 'amura',
                            'month' => '2026-10',
                            'method' => 'linear',
                            'include_cs' => false,
                        ],
                    ],
                ]);
            $resLin->assertOk();
            $bodyLin = json_decode((string) $resLin->json('result.content.0.text'), true);
            $this->assertSame('linear', $bodyLin['forecast']['method']);
            $this->assertArrayNotHasKey('cs_forecast', $bodyLin);
            $this->assertSame(3_240_000.0, (float) $bodyLin['forecast']['projected_eom_gmv']);
        } finally {
            Carbon::setTestNow();
        }
    }
}
