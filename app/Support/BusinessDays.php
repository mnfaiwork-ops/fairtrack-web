<?php

namespace App\Support;

use Carbon\CarbonInterface;

/**
 * Hari kerja Senin-Sabtu, sama dengan gmvPace.ts di frontend. Order Minggu dibukukan ke Senin
 * (BUSINESS_DAY), jadi Minggu tidak pernah menambah GMV dan tidak dihitung di runrate.
 * Tanggal merah tidak dikecualikan.
 */
class BusinessDays
{
    /** Hari kerja dari tanggal 1 sampai tanggal `$date`, inklusif. */
    public static function elapsedThrough(CarbonInterface $date): int
    {
        $n = 0;
        for ($d = $date->copy()->startOfMonth(); $d->lte($date); $d = $d->addDay()) {
            if (! $d->isSunday()) {
                $n++;
            }
        }

        return $n;
    }

    /** Hari kerja sebulan penuh untuk bulan yang memuat `$date`. */
    public static function inMonth(CarbonInterface $date): int
    {
        return self::elapsedThrough($date->copy()->endOfMonth()->startOfDay());
    }
}
