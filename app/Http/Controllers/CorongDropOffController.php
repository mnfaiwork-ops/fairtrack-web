<?php

namespace App\Http\Controllers;

use App\Lead\FunnelRefresh;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Corong Drop-off (khusus web): menjumlahkan funnel_gate_rows sesuai brand dan rentang tanggal order
 * pertama. Definisi: docs/superpowers/specs/2026-12-04-corong-drop-off-design.md.
 */
class CorongDropOffController extends Controller
{
    private const GATES = [1 => [1, 2], 2 => [2, 3], 3 => [3, 4], 4 => [4, 6]];

    private const SKU_MIN_RESOLVED = 30;

    private const SKU_LIST_SIZE = 10;

    private const TREND_MONTHS = 12;

    private const EXPORT_LIMIT = 100000;

    public function show(Request $request): JsonResponse
    {
        [$where, $bindings, $brand] = $this->filter($request);

        $meta = DB::selectOne('SELECT max(computed_at) AS computed_at, max(as_of) AS as_of FROM funnel_gate_rows'.($brand ? ' WHERE brand = ?' : ''), $brand ? [$brand] : []);
        if (! $meta || $meta->computed_at === null) {
            return response()->json(['computed_at' => null]);
        }

        $counts = "count(*) AS masuk, count(*) FILTER (WHERE status = 'naik') AS naik,
            count(*) FILTER (WHERE status = 'drop') AS drop, count(*) FILTER (WHERE status = 'jalan') AS jalan";
        $gap = 'target_date - entry_date';
        $gateRows = collect(DB::select("SELECT gate, {$counts},
                avg(target_value) FILTER (WHERE status = 'naik') AS avg_target_value,
                percentile_disc(0.5) WITHIN GROUP (ORDER BY {$gap}) FILTER (WHERE status = 'naik') AS median,
                count(*) FILTER (WHERE status = 'naik' AND {$gap} <= 14) AS b0,
                count(*) FILTER (WHERE status = 'naik' AND {$gap} BETWEEN 15 AND 30) AS b1,
                count(*) FILTER (WHERE status = 'naik' AND {$gap} BETWEEN 31 AND 45) AS b2,
                count(*) FILTER (WHERE status = 'naik' AND {$gap} BETWEEN 46 AND 60) AS b3,
                count(*) FILTER (WHERE status = 'naik' AND {$gap} BETWEEN 61 AND 90) AS b4,
                count(*) FILTER (WHERE status = 'naik' AND {$gap} > 90) AS b5
            FROM funnel_gate_rows WHERE {$where} GROUP BY gate", $bindings))->keyBy('gate');

        $cs = collect(DB::select("SELECT gate, cs, {$counts} FROM funnel_gate_rows WHERE {$where} GROUP BY gate, cs
            ORDER BY gate, count(*) FILTER (WHERE status = 'drop') DESC, cs", $bindings))->groupBy('gate');
        $sku = collect(DB::select("SELECT gate, s.sku, {$counts} FROM funnel_gate_rows CROSS JOIN LATERAL unnest(entry_skus) AS s(sku)
            WHERE {$where} GROUP BY gate, s.sku", $bindings))->groupBy('gate');
        $onboarding = collect(DB::select("SELECT onboarding_state AS key, {$counts} FROM funnel_gate_rows
            WHERE {$where} AND gate = 1 GROUP BY onboarding_state", $bindings))->keyBy('key');
        $followup = collect(DB::select("SELECT gate, has_followup, {$counts} FROM funnel_gate_rows
            WHERE {$where} GROUP BY gate, has_followup", $bindings))->groupBy('gate');
        // Tren tidak ikut periode: semua bulan, hanya customer yang sudah lewat 90 hari sejak masuk tahap.
        $trend = collect(DB::select("SELECT gate, to_char(date_trunc('month', entry_date), 'YYYY-MM') AS month, count(*) AS customers,
                count(*) FILTER (WHERE target_date IS NOT NULL AND target_date <= entry_date + 90) AS naik90
            FROM funnel_gate_rows WHERE entry_date + 90 <= as_of".($brand ? ' AND brand = ?' : '').'
            GROUP BY 1, 2 ORDER BY 1, 2', $brand ? [$brand] : []))->groupBy('gate');
        $since = DB::selectOne("SELECT min(track_date) AS d FROM daily_tracker WHERE track_date ~ '^\\d{4}-\\d{2}-\\d{2}$'");

        $gates = [];
        foreach (self::GATES as $gate => [$entry, $target]) {
            $row = $gateRows->get($gate);
            $c = $this->counts($row);
            $pct = $this->pct($c);
            $gates[] = $c + [
                'gate' => $gate, 'entry' => $entry, 'target' => $target, 'pct' => $pct,
                'cs' => collect($cs->get($gate, []))->map(fn ($r) => ['cs' => $r->cs] + $this->counts($r) + ['pct' => $this->pct($this->counts($r))])->values()->all(),
                'sku' => $this->skuLists(collect($sku->get($gate, [])), $pct),
                'touch' => array_filter([
                    'onboarding' => $gate === 1 ? $this->onboarding($onboarding) : null,
                    'followup' => ['rows' => collect(['ada' => true, 'tidak' => false])->map(function ($flag, $key) use ($followup, $gate) {
                        $r = collect($followup->get($gate, []))->firstWhere('has_followup', $flag);

                        return ['key' => $key] + $this->counts($r) + ['pct' => $this->pct($this->counts($r))];
                    })->values()->all()],
                ]),
                'timing' => [
                    'bins' => $row ? [(int) $row->b0, (int) $row->b1, (int) $row->b2, (int) $row->b3, (int) $row->b4, (int) $row->b5] : [0, 0, 0, 0, 0, 0],
                    'median' => $row && $row->median !== null ? (int) $row->median : null,
                ],
                'trend' => collect($trend->get($gate, []))->slice(-self::TREND_MONTHS)->map(fn ($r) => [
                    'month' => $r->month, 'customers' => (int) $r->customers,
                    'pct' => round(100 * $r->naik90 / $r->customers, 1),
                ])->values()->all(),
                'value' => $pct === null || ! $row || $row->avg_target_value === null ? null : [
                    'avg_target_value' => (int) round($row->avg_target_value),
                    'drop' => $c['drop'], 'resolved' => $c['naik'] + $c['drop'],
                ],
            ];
        }

        $first = $gates[0];

        return response()->json([
            'computed_at' => Carbon::parse($meta->computed_at)->setTimezone('Asia/Jakarta')->toIso8601String(),
            'as_of' => $meta->as_of,
            'at_risk_days' => $brand ? [$brand => FunnelRefresh::AT_RISK_DAYS[$brand]] : FunnelRefresh::AT_RISK_DAYS,
            'followup_since' => $since?->d,
            // Lapisan ke-n = customer dengan order ≥ n, yaitu yang naik di gerbang sebelumnya.
            'layers' => [
                ['order' => 1, 'customers' => $first['masuk']],
                ['order' => 2, 'customers' => $gates[0]['naik']],
                ['order' => 3, 'customers' => $gates[1]['naik']],
                ['order' => 4, 'customers' => $gates[2]['naik']],
                ['order' => 6, 'customers' => $gates[3]['naik']],
            ],
            'gates' => $gates,
        ]);
    }

    public function dropCustomers(Request $request): JsonResponse
    {
        $gate = $request->validate(['gate' => ['required', 'integer', Rule::in(array_keys(self::GATES))]])['gate'];
        [$where, $bindings] = $this->filter($request);
        $query = DB::table('funnel_gate_rows')->whereRaw($where, $bindings)->where('gate', (int) $gate)->where('status', 'drop');
        $total = (clone $query)->count();
        // Batas export 100 rb baris; yang terakhir order paling lama dibuang lebih dulu.
        $ids = $query->orderByDesc('entry_date')->orderBy('customer_id')->limit(self::EXPORT_LIMIT)
            ->pluck('customer_id')->map(fn ($id) => (int) $id);

        return response()->json(['ids' => $ids, 'total' => $total]);
    }

    /** @return array{0:string, 1:list<string>, 2:?string} */
    private function filter(Request $request): array
    {
        $data = $request->validate([
            'brand' => ['nullable', Rule::in(array_keys(FunnelRefresh::AT_RISK_DAYS))],
            'from' => ['nullable', 'date_format:Y-m-d'],
            'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from'],
        ]);
        $where = ['true'];
        $bindings = [];
        foreach (['brand' => 'brand = ?', 'from' => 'first_order_date >= ?', 'to' => 'first_order_date <= ?'] as $key => $sql) {
            if (! empty($data[$key])) {
                $where[] = $sql;
                $bindings[] = $data[$key];
            }
        }

        return [implode(' AND ', $where), $bindings, $data['brand'] ?? null];
    }

    /** @return array{masuk:int, naik:int, drop:int, jalan:int} */
    private function counts(?object $r): array
    {
        return ['masuk' => (int) ($r->masuk ?? 0), 'naik' => (int) ($r->naik ?? 0), 'drop' => (int) ($r->drop ?? 0), 'jalan' => (int) ($r->jalan ?? 0)];
    }

    /** % naik dari yang sudah jelas; null kalau lebih dari separuh masih berjalan atau belum ada yang jelas. */
    private function pct(array $c): ?float
    {
        $resolved = $c['naik'] + $c['drop'];
        if ($resolved === 0 || $c['jalan'] * 2 > $c['masuk']) {
            return null;
        }

        return round(100 * $c['naik'] / $resolved, 1);
    }

    /** Daftar SKU satu gerbang untuk satu CS; rata-rata pembandingnya tetap rata-rata gerbang semua CS. */
    public function sku(Request $request): JsonResponse
    {
        $data = $request->validate([
            'gate' => ['required', 'integer', Rule::in(array_keys(self::GATES))],
            'cs' => ['required', 'string', 'max:200'],
        ]);
        [$where, $bindings] = $this->filter($request);
        $gate = (int) $data['gate'];
        $counts = "count(*) AS masuk, count(*) FILTER (WHERE status = 'naik') AS naik,
            count(*) FILTER (WHERE status = 'drop') AS drop, count(*) FILTER (WHERE status = 'jalan') AS jalan";
        $all = DB::selectOne("SELECT {$counts} FROM funnel_gate_rows WHERE {$where} AND gate = ?", [...$bindings, $gate]);
        $rows = DB::select("SELECT s.sku, {$counts} FROM funnel_gate_rows CROSS JOIN LATERAL unnest(entry_skus) AS s(sku)
            WHERE {$where} AND gate = ? AND cs = ? GROUP BY s.sku", [...$bindings, $gate, $data['cs']]);

        return response()->json($this->skuLists(collect($rows), $this->pct($this->counts($all))));
    }

    /**
     * SKU tampil kalau naik + drop >= 30 dan paling banyak separuh customernya masih berjalan.
     * "hidden" = SKU yang cukup besar (>= 30 customer) tapi belum matang, mis. SKU yang baru dijual.
     */
    private function skuLists($rows, ?float $gatePct): array
    {
        $shown = [];
        $hidden = [];
        foreach ($rows as $r) {
            $c = $this->counts($r);
            $resolved = $c['naik'] + $c['drop'];
            $pct = $this->pct($c);
            if ($pct === null && $c['masuk'] >= self::SKU_MIN_RESOLVED) {
                $hidden[] = ['sku' => $r->sku, 'customers' => $c['masuk'], 'jalan' => $c['jalan']];
            }
            if ($resolved < self::SKU_MIN_RESOLVED || $pct === null || $gatePct === null) {
                continue;
            }
            $shown[] = ['sku' => $r->sku, 'customers' => $c['masuk']] + $c + ['pct' => $pct, 'delta' => round($pct - $gatePct, 1)];
        }
        $up = collect($shown)->filter(fn ($s) => $s['delta'] > 0)->sortByDesc('delta')->take(self::SKU_LIST_SIZE)->values()->all();
        $down = collect($shown)->filter(fn ($s) => $s['delta'] < 0)->sortBy('delta')->take(self::SKU_LIST_SIZE)->values()->all();

        $hidden = collect($hidden)->sortByDesc('customers')->take(5)->values()->all();

        return ['up' => $up, 'down' => $down, 'hidden' => $hidden];
    }

    private function onboarding($byState): array
    {
        $rows = [];
        foreach (['dijalankan', 'terjadwal', 'tanpa_jadwal'] as $key) {
            $c = $this->counts($byState->get($key));
            $rows[] = ['key' => $key] + $c + ['pct' => $this->pct($c)];
        }

        return ['rows' => $rows, 'ignored' => (int) ($byState->get('diabaikan')->masuk ?? 0)];
    }
}
