<?php

namespace App\Jobs;

use App\Kirimdev\KirimdevSync;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

/** Tombol "Sinkron sekarang" di Pengaturan > Kirimdev. Dijalankan worker queue dari scheduler. */
class RunKirimdevSync implements ShouldBeUnique, ShouldQueue
{
    use Queueable;

    public int $timeout = 900;

    public int $uniqueFor = 900;

    public function handle(KirimdevSync $sync): void
    {
        foreach (KirimdevSync::BRANDS as $brand) {
            $sync->syncBrand($brand);
        }
    }
}
