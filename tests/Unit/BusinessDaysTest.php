<?php

namespace Tests\Unit;

use App\Support\BusinessDays;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\TestCase;

class BusinessDaysTest extends TestCase
{
    public function test_november_2026_has_25_business_days(): void
    {
        $this->assertSame(25, BusinessDays::inMonth(Carbon::create(2026, 11, 30, 10, 0, 0, 'Asia/Jakarta')));
    }

    public function test_sunday_adds_no_business_day(): void
    {
        // Okt 2026: Sabtu 3 = 3, Minggu 4 = 3, Senin 5 = 4. Nov 2026 mulai hari Minggu.
        $this->assertSame(3, BusinessDays::elapsedThrough(Carbon::create(2026, 10, 3, 9, 0, 0, 'Asia/Jakarta')));
        $this->assertSame(3, BusinessDays::elapsedThrough(Carbon::create(2026, 10, 4, 9, 0, 0, 'Asia/Jakarta')));
        $this->assertSame(4, BusinessDays::elapsedThrough(Carbon::create(2026, 10, 5, 23, 59, 0, 'Asia/Jakarta')));
        $this->assertSame(0, BusinessDays::elapsedThrough(Carbon::create(2026, 11, 1, 12, 0, 0, 'Asia/Jakarta')));
    }

    public function test_input_date_is_not_changed(): void
    {
        $now = Carbon::create(2026, 11, 18, 15, 0, 0, 'Asia/Jakarta');
        BusinessDays::inMonth($now);
        BusinessDays::elapsedThrough($now);
        $this->assertSame('2026-11-18 15:00:00', $now->format('Y-m-d H:i:s'));
    }
}
