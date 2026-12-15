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
        // Docs Everpro menyebut 1000 request per menit; kunci per brand+IP agar flood tanpa signature dari IP lain tidak menghabiskan kuota server Everpro.
        RateLimiter::for('everpro-callback', fn (Request $request) => Limit::perMinute(3000)->by('everpro|'.$request->route('brand').'|'.$request->ip()));

        // Batas request MCP HTTP: pra-autentikasi per IP + 60x/menit per token.
        RateLimiter::for('mcp-ip', fn (Request $request) => Limit::perMinute(60)->by('mcp|ip|'.$request->ip()));
        RateLimiter::for('mcp', function (Request $request) {
            $tokenId = $request->attributes->get('mcp_token')?->id;

            return Limit::perMinute(60)->by($tokenId ? 'mcp|token|'.$tokenId : 'mcp|ip|'.$request->ip());
        });

        // Batas REST API eksternal (/api/v1): pra-autentikasi per IP + per token sesuai rate_limit masing-masing.
        RateLimiter::for('ext-api-ip', fn (Request $request) => Limit::perMinute(120)->by('ext-api|ip|'.$request->ip()));
        RateLimiter::for('ext-api', function (Request $request) {
            $token = $request->attributes->get('api_token');
            $limit = max(1, min(5000, (int) ($token?->rate_limit ?? 120)));

            return Limit::perMinute($limit)->by($token ? 'ext-api|token|'.$token->id : 'ext-api|ip|'.$request->ip());
        });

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
