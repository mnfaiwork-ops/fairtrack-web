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
