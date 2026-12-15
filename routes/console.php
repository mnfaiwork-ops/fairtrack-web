<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Pull Soscom (near real-time 5 menit di jam kerja untuk deteksi cepat paket bermasalah 14 hari terakhir,
// plus 3 lapis standar). Butuh cron server:
// * * * * * cd <repo> && php artisan schedule:run >> /dev/null 2>&1
Schedule::command('fairtrack:soscom-sync realtime')->everyFiveMinutes()->timezone('Asia/Jakarta')->between('07:00', '21:00')->withoutOverlapping(4);
Schedule::command('fairtrack:soscom-sync hourly')->everyThirtyMinutes()->withoutOverlapping(25);
Schedule::command('fairtrack:soscom-sync daily')->dailyAt('08:00')->withoutOverlapping(60);
Schedule::command('fairtrack:soscom-sync weekly')->weeklyOn(1, '08:15')->withoutOverlapping(60);
Schedule::command('fairtrack:schedule-sync')->hourlyAt(40)->withoutOverlapping(50);
// Status CLTV, kematangan, dan recency RFM bergantung pada tanggal, jadi dihitung ulang tiap hari.
Schedule::command('fairtrack:derived-refresh')->dailyAt('02:00')->withoutOverlapping(120);
Schedule::command('fairtrack:derived-run-requested')->everyMinute()->withoutOverlapping(180);
// Callback Everpro diproses lewat queue. PC kantor hanya menjalankan schedule:run, jadi worker dinyalakan dari sini.
Schedule::command('queue:work --stop-when-empty --max-time=50')->everyMinute()->withoutOverlapping(5);
// Notifikasi browser (Web Push) untuk item lonceng baru. Tanpa kunci VAPID command langsung selesai.
Schedule::command('fairtrack:push-notify')->everyMinute()->withoutOverlapping(5);
// Broadcast Kirimdev dan penerimanya, seperti auto-sync 15 menit di desktop. Brand tanpa key dilewati.
Schedule::command('fairtrack:kirimdev-sync')->everyFifteenMinutes()->withoutOverlapping(60);
// Chat Prioritas: eskalasi 3 menit, tutup chat diam, hapus setelah 45 hari.
Schedule::command('chat:sweep')->everyMinute()->withoutOverlapping(5);
