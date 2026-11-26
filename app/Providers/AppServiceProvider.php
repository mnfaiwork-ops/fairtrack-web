<?php

namespace App\Providers;

use App\Lead\QueryCache;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Console\Events\CommandFinished;
use Illuminate\Queue\Events\JobProcessed;
use Illuminate\Support\Facades\Event;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Cache gateway Lead (QueryCache) dibuang setelah data berubah dari luar request web:
        // job queue (callback Everpro, sinkron Kirimdev) dan command yang menulis data.
        // derived-run-requested jalan tiap menit, jadi command itu membuang cache sendiri hanya saat bekerja.
        Event::listen(JobProcessed::class, fn () => QueryCache::invalidate());
        Event::listen(CommandFinished::class, function (CommandFinished $e) {
            $writers = ['fairtrack:soscom-sync', 'fairtrack:soscom-pull', 'fairtrack:schedule-sync', 'fairtrack:derived-refresh',
                'fairtrack:kirimdev-sync', 'fairtrack:import-lead', 'fairtrack:merge-desktop-status', 'fairtrack:merge-placeholder-orders',
                'fairtrack:map-cs-accounts', 'migrate', 'db:seed'];
            if (in_array($e->command, $writers, true)) {
                QueryCache::invalidate();
            }
        });

        // Batas percobaan login: 5x/menit per username+IP, plus 20x/menit per IP.
        // Docs Everpro menyebut 1000 request per menit; beri ruang supaya lonjakan broadcast tidak ditolak.
        RateLimiter::for('everpro-callback', fn (Request $request) => Limit::perMinute(3000)->by('everpro|'.$request->route('brand')));

        RateLimiter::for('login', function (Request $request) {
            $username = is_string($u = $request->input('username')) ? mb_strtolower(trim($u)) : '';
            $tooMany = fn () => response()->json(['error' => 'Terlalu banyak percobaan login, coba lagi 1 menit lagi'], 429);

            return [
                Limit::perMinute(5)->by($username.'|'.$request->ip())->response($tooMany),
                Limit::perMinute(20)->by($request->ip())->response($tooMany),
            ];
        });
    }
}
