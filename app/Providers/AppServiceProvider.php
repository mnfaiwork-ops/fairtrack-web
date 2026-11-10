<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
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
