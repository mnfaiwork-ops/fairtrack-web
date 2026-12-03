<?php

namespace App\Support;

use Carbon\Carbon;
use Carbon\CarbonInterface;

/**
 * Mesin proyeksi GMV akhir bulan (EOM) — paritas penuh dengan frontend/src/lib/forecastQueries.ts.
 *
 * Mendukung dua metode:
 * - `hybrid` (default): kurva kumulatif historis 3 bulan terakhir pada posisi hari kerja yang sama
 *   + bobot hari kerja (Senin–Sabtu, Minggu libur = 0) + shrinkage halus ke prior 3 bulan.
 * - `linear`: regresi linear GMV kumulatif di-anchor ke titik aktual terakhir (sumbu hari kerja).
 */
class ForecastEngine
{
    /** @return list<int> Nomor hari kalender (1..N) yang bukan Minggu. */
    public static function workdaysOf(string $yearMonth): array
    {
        $start = Carbon::createFromFormat('Y-m-d', $yearMonth.'-01', 'Asia/Jakarta')->startOfDay();
        $dim = $start->daysInMonth;
        $res = [];
        for ($d = 1; $d <= $dim; $d++) {
            if ($start->copy()->day($d)->dayOfWeek !== CarbonInterface::SUNDAY) {
                $res[] = $d;
            }
        }

        return $res;
    }

    /** 0 = Minggu, 1 = Senin .. 6 = Sabtu. */
    public static function dayOfWeekOf(string $yearMonth, int $day): int
    {
        return Carbon::createFromFormat('Y-m-d', sprintf('%s-%02d', $yearMonth, $day), 'Asia/Jakarta')->dayOfWeek;
    }

    /** Indeks hari kerja (Senin–Sabtu) dari tanggal 1 s.d. `$day`, inklusif. Minggu = Sabtu sebelumnya. */
    public static function businessDayIndex(string $yearMonth, int $day): int
    {
        if ($day < 1) {
            return 0;
        }
        $n = 0;
        foreach (self::workdaysOf($yearMonth) as $wd) {
            if ($wd <= $day) {
                $n++;
            }
        }

        return $n;
    }

    /** Hari kerja berjalan untuk `$yearMonth` relatif terhadap `$now` (WIB). */
    public static function businessDaysElapsed(string $yearMonth, ?CarbonInterface $now = null): int
    {
        $now = ($now ?? Carbon::now('Asia/Jakarta'))->copy()->setTimezone('Asia/Jakarta');
        $curYm = $now->format('Y-m');
        if ($yearMonth === $curYm) {
            return self::businessDayIndex($yearMonth, $now->day);
        }
        if ($yearMonth > $curYm) {
            return 0;
        }

        return count(self::workdaysOf($yearMonth));
    }

    /** @return list<string> Daftar `YYYY-MM` sebanyak `$count` bulan sebelum `$yearMonth` (urut naik). */
    public static function prevYearMonths(string $yearMonth, int $count = 3): array
    {
        $base = Carbon::createFromFormat('Y-m-d', $yearMonth.'-01', 'Asia/Jakarta')->startOfDay();
        $out = [];
        for ($i = $count; $i >= 1; $i--) {
            $out[] = $base->copy()->subMonths($i)->format('Y-m');
        }

        return $out;
    }

    /**
     * @param  list<array{day: int, gmv: float}>  $daily
     * @param  list<array{yearMonth: string, daily: list<array{day: int, gmv: float}>}>  $historyMonths
     * @return array<string, mixed>
     */
    public static function buildHybrid(
        string $yearMonth,
        array $daily,
        array $historyMonths,
        int $daysElapsed,
        float $targetGmv,
    ): array {
        $dim = Carbon::createFromFormat('Y-m-d', $yearMonth.'-01', 'Asia/Jakarta')->daysInMonth;

        $validHist = [];
        foreach ($historyMonths as $h) {
            $map = [];
            $total = 0.0;
            foreach ($h['daily'] as $r) {
                $day = (int) $r['day'];
                $gmv = (float) $r['gmv'];
                $map[$day] = ($map[$day] ?? 0.0) + $gmv;
                $total += $gmv;
            }
            $wds = self::workdaysOf($h['yearMonth']);
            if ($total > 0 && count($wds) > 0) {
                $validHist[] = [
                    'yearMonth' => $h['yearMonth'],
                    'map' => $map,
                    'total' => $total,
                    'workdays' => $wds,
                ];
            }
        }

        if ($validHist === []) {
            $lin = self::buildLinear($yearMonth, $daily, $daysElapsed, $targetGmv);
            if ($lin['ok']) {
                $lin['fallback_note'] = 'Belum ada data bulan sebelumnya — memakai regresi linear.';
            }

            return $lin;
        }

        if ($daily === []) {
            return ['ok' => false, 'error' => 'Belum ada transaksi untuk bulan ini.'];
        }

        // 1. Bobot relatif hari kerja Senin (1) .. Sabtu (6).
        $dowSums = [1 => 0.0, 2 => 0.0, 3 => 0.0, 4 => 0.0, 5 => 0.0, 6 => 0.0];
        $dowCounts = [1 => 0, 2 => 0, 3 => 0, 4 => 0, 5 => 0, 6 => 0];
        foreach ($validHist as $h) {
            foreach ($h['workdays'] as $d) {
                $dow = self::dayOfWeekOf($h['yearMonth'], $d);
                if ($dow >= 1 && $dow <= 6) {
                    $dowSums[$dow] += $h['map'][$d] ?? 0.0;
                    $dowCounts[$dow]++;
                }
            }
        }
        $rawDowAvg = [];
        foreach (range(1, 6) as $dw) {
            if ($dowCounts[$dw] > 0) {
                $rawDowAvg[$dw] = $dowSums[$dw] / $dowCounts[$dw];
            }
        }
        $meanDow = count($rawDowAvg) > 0 ? array_sum($rawDowAvg) / count($rawDowAvg) : 1.0;
        $dowWeights = [];
        foreach (range(1, 6) as $dw) {
            $ratio = ($meanDow > 0 && isset($rawDowAvg[$dw])) ? $rawDowAvg[$dw] / $meanDow : 1.0;
            $dowWeights[$dw] = self::clamp($ratio, 0.65, 1.50);
        }

        // 2. Kurva porsi kumulatif historis per posisi hari kerja ke-k.
        $wdsTarget = self::workdaysOf($yearMonth);
        $totalWorkdays = count($wdsTarget);
        $cumShares = [0.0];
        $histSharesAtK = [[]];
        for ($k = 1; $k <= $totalWorkdays; $k++) {
            $frac = $k / $totalWorkdays;
            $perMonth = [];
            foreach ($validHist as $h) {
                $lenP = count($h['workdays']);
                $kp = (int) self::clamp((float) round($frac * $lenP), 1, $lenP);
                $c = 0.0;
                for ($i = 0; $i < $kp; $i++) {
                    $c += $h['map'][$h['workdays'][$i]] ?? 0.0;
                }
                $perMonth[] = $c / $h['total'];
            }
            $avg = array_sum($perMonth) / count($perMonth);
            $cumShares[] = max(end($cumShares), $avg);
            $histSharesAtK[] = $perMonth;
        }
        $cumShares[$totalWorkdays] = 1.0;

        // 3. Porsi harian bulan target (Minggu = 0).
        $rawDayWeight = [];
        $sumWeight = 0.0;
        $wdCursor = 0;
        for ($d = 1; $d <= $dim; $d++) {
            $dow = self::dayOfWeekOf($yearMonth, $d);
            if ($dow === CarbonInterface::SUNDAY) {
                $rawDayWeight[$d] = 0.0;
            } else {
                $wdCursor++;
                $inc = max(0.002, $cumShares[$wdCursor] - $cumShares[$wdCursor - 1]);
                $w = $inc * $dowWeights[$dow];
                $rawDayWeight[$d] = $w;
                $sumWeight += $w;
            }
        }
        $dayShare = [];
        for ($d = 1; $d <= $dim; $d++) {
            $dayShare[$d] = $sumWeight > 0 ? $rawDayWeight[$d] / $sumWeight : 0.0;
        }

        // 4. Aktual kumulatif & proyeksi EOM (shrinkage prior = 3 hari kerja).
        usort($daily, fn ($a, $b) => $a['day'] <=> $b['day']);
        $currentGmv = 0.0;
        foreach ($daily as $r) {
            $currentGmv += (float) $r['gmv'];
        }
        $lastDayNum = (int) $daily[count($daily) - 1]['day'];
        $lastWorkdayIdx = max(1, self::businessDayIndex($yearMonth, $lastDayNum));

        $elapsedShare = 0.0;
        for ($d = 1; $d <= $lastDayNum; $d++) {
            $elapsedShare += $dayShare[$d];
        }
        $remainingShare = max(0.0, 1.0 - $elapsedShare);

        $priorEom = array_sum(array_column($validHist, 'total')) / count($validHist);
        $curveEom = $elapsedShare > 0 ? $currentGmv / $elapsedShare : $priorEom;
        $blendWeight = $lastWorkdayIdx / ($lastWorkdayIdx + 3.0);
        $curveRemaining = max(0.0, $curveEom - $currentGmv);
        $priorRemaining = $priorEom * $remainingShare;
        $projectedRemaining = $remainingShare > 0
            ? $blendWeight * $curveRemaining + (1.0 - $blendWeight) * $priorRemaining
            : 0.0;
        $projectedEomGmv = max($currentGmv, $currentGmv + $projectedRemaining);

        // 5. Estimasi margin error empiris & label keyakinan.
        $kClamped = (int) self::clamp((float) $lastWorkdayIdx, 1, $totalWorkdays);
        $sharesHere = $histSharesAtK[$kClamped] ?? [];
        $dispersion = 0.0;
        if (count($sharesHere) >= 2) {
            $meanS = array_sum($sharesHere) / count($sharesHere);
            $mad = 0.0;
            foreach ($sharesHere as $s) {
                $mad += abs($s - $meanS);
            }
            $mad /= count($sharesHere);
            $dispersion = $meanS > 0 ? $mad / $meanS : 0.0;
        }
        $errorMarginPct = $remainingShare <= 0
            ? 0.0
            : self::clamp(0.05 + 0.14 * $remainingShare + 0.35 * $dispersion, 0.06, 0.25);

        if ($errorMarginPct <= 0.10 || $daysElapsed >= 15) {
            $confidenceLabel = 'Akurasi Tinggi';
        } elseif ($errorMarginPct <= 0.16 || $daysElapsed >= 7) {
            $confidenceLabel = 'Akurasi Sedang';
        } else {
            $confidenceLabel = 'Akurasi Rendah';
        }

        $projectedLow = round($currentGmv + $projectedRemaining * max(0.0, 1.0 - $errorMarginPct), 2);
        $projectedHigh = round($currentGmv + $projectedRemaining * (1.0 + $errorMarginPct), 2);

        $daysRemaining = max(0, $totalWorkdays - $daysElapsed);
        $requiredDailyRate = ($daysRemaining > 0 && $targetGmv > 0)
            ? ($targetGmv - $currentGmv) / $daysRemaining
            : 0.0;
        $pctOfTarget = $targetGmv > 0 ? ($projectedEomGmv / $targetGmv) * 100.0 : 0.0;

        $dowNamed = [
            'senin' => round($dowWeights[1], 3),
            'selasa' => round($dowWeights[2], 3),
            'rabu' => round($dowWeights[3], 3),
            'kamis' => round($dowWeights[4], 3),
            'jumat' => round($dowWeights[5], 3),
            'sabtu' => round($dowWeights[6], 3),
        ];

        return [
            'ok' => true,
            'method' => 'hybrid',
            'current_gmv' => round($currentGmv, 2),
            'projected_eom_gmv' => round($projectedEomGmv, 2),
            'projected_range_low' => $projectedLow,
            'projected_range_high' => $projectedHigh,
            'target_gmv' => round($targetGmv, 2),
            'pct_of_target' => round($pctOfTarget, 2),
            'days_elapsed' => $daysElapsed,
            'days_remaining' => $daysRemaining,
            'days_in_month' => $totalWorkdays,
            'required_daily_rate' => round($requiredDailyRate, 2),
            'error_margin_pct' => round($errorMarginPct * 100.0, 1),
            'confidence_label' => $confidenceLabel,
            'history_months_used' => array_column($validHist, 'yearMonth'),
            'dow_weights' => $dowNamed,
        ];
    }

    /**
     * @param  list<array{day: int, gmv: float}>  $daily
     * @return array<string, mixed>
     */
    public static function buildLinear(
        string $yearMonth,
        array $daily,
        int $daysElapsed,
        float $targetGmv,
    ): array {
        if (count($daily) < 3) {
            return ['ok' => false, 'error' => 'Data terlalu sedikit untuk regresi linear (minimal 3 hari).'];
        }

        usort($daily, fn ($a, $b) => $a['day'] <=> $b['day']);
        $xs = [];
        $ys = [];
        $cum = 0.0;
        foreach ($daily as $r) {
            $cum += (float) $r['gmv'];
            $xs[] = (float) self::businessDayIndex($yearMonth, (int) $r['day']);
            $ys[] = $cum;
        }

        $n = count($xs);
        $xMean = array_sum($xs) / $n;
        $yMean = array_sum($ys) / $n;
        $sxx = 0.0;
        $syy = 0.0;
        $sxy = 0.0;
        for ($i = 0; $i < $n; $i++) {
            $dx = $xs[$i] - $xMean;
            $dy = $ys[$i] - $yMean;
            $sxx += $dx * $dx;
            $syy += $dy * $dy;
            $sxy += $dx * $dy;
        }

        $slope = $sxx > 0 ? $sxy / $sxx : 0.0;
        $rSquared = $sxx > 0
            ? ($syy > 0 ? ($sxy * $sxy) / ($sxx * $syy) : 1.0)
            : ($syy === 0.0 ? 1.0 : 0.0);

        $lastX = $xs[$n - 1];
        $currentGmv = $ys[$n - 1];
        $totalX = count(self::workdaysOf($yearMonth));
        $anchoredIntercept = $currentGmv - $slope * $lastX;
        $projectedEomGmv = max($currentGmv, $slope * $totalX + $anchoredIntercept);

        $projectedLow = round(max($currentGmv, $slope * 0.90 * $totalX + $anchoredIntercept), 2);
        $projectedHigh = round(max($currentGmv, $slope * 1.10 * $totalX + $anchoredIntercept), 2);

        $daysRemaining = max(0, $totalX - $daysElapsed);
        $requiredDailyRate = ($daysRemaining > 0 && $targetGmv > 0)
            ? ($targetGmv - $currentGmv) / $daysRemaining
            : 0.0;
        $pctOfTarget = $targetGmv > 0 ? ($projectedEomGmv / $targetGmv) * 100.0 : 0.0;

        $confidenceLabel = $rSquared >= 0.85
            ? 'Akurasi Tinggi'
            : ($rSquared >= 0.60 ? 'Akurasi Sedang' : 'Akurasi Rendah');

        return [
            'ok' => true,
            'method' => 'linear',
            'current_gmv' => round($currentGmv, 2),
            'projected_eom_gmv' => round($projectedEomGmv, 2),
            'projected_range_low' => $projectedLow,
            'projected_range_high' => $projectedHigh,
            'target_gmv' => round($targetGmv, 2),
            'pct_of_target' => round($pctOfTarget, 2),
            'days_elapsed' => $daysElapsed,
            'days_remaining' => $daysRemaining,
            'days_in_month' => $totalX,
            'required_daily_rate' => round($requiredDailyRate, 2),
            'r_squared' => round($rSquared, 4),
            'confidence_label' => $confidenceLabel,
        ];
    }

    private static function clamp(float $v, float $lo, float $hi): float
    {
        return max($lo, min($hi, $v));
    }
}
