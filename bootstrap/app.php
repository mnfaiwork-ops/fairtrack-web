<?php

use App\Http\Middleware\ChatHost;
use App\Http\Middleware\EnsureBrandScope;
use App\Http\Middleware\EnsurePasswordChanged;
use App\Http\Middleware\EnsureRole;
use App\Http\Middleware\InvalidateLeadQueryCache;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Http\Request;
use Illuminate\Session\Middleware\AuthenticateSession;
use Illuminate\Support\Facades\Route;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
        then: function () {
            // AuthenticateSession: sesi yang tersimpan dengan hash password lama otomatis logout,
            // apa pun driver sesinya (ganti/reset password memutus perangkat lain).
            Route::middleware(['web', AuthenticateSession::class])->prefix('api')->group(base_path('routes/api.php'));
            // Callback Everpro datang dari server Everpro: tanpa sesi, tanpa CSRF, dijaga signature.
            Route::middleware('throttle:everpro-callback')->prefix('api')->group(base_path('routes/everpro.php'));
            // REST API eksternal (/api/v1): stateless, tanpa sesi/CSRF, dijaga Bearer token ApiToken (fta_...).
            Route::middleware('throttle:ext-api-ip')->prefix('api/v1')->group(base_path('routes/v1.php'));
            // Chat Prioritas sisi customer: tanpa sesi, hanya di host publik prioritas.* (ChatHost).
            Route::prefix('chat-api')->group(base_path('routes/chat.php'));
        },
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->alias([
            'role' => EnsureRole::class,
            'password.changed' => EnsurePasswordChanged::class,
            'brand.scope' => EnsureBrandScope::class,
        ]);
        // IP asli klien di belakang Caddy/tunnel: daftar proxy dibaca dari config('app.trusted_proxies').
        $middleware->replace(\Illuminate\Http\Middleware\TrustProxies::class, \App\Http\Middleware\TrustProxies::class);
        // Request tulis apa pun (termasuk callback Everpro) membuang cache gateway Lead.
        $middleware->append(InvalidateLeadQueryCache::class);
        $middleware->append(ChatHost::class);
        // Default Laravel mengarah ke route('login') yang tidak ada (login di SPA) → 500.
        $middleware->redirectGuestsTo('/');
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // Sesi diputus (mis. password diganti di perangkat lain): format error sama dengan EnsureRole.
        $exceptions->render(function (AuthenticationException $e, Request $request) {
            if ($request->is('api/*')) {
                return response()->json(['error' => 'Sesi berakhir, silakan login lagi'], 401);
            }
        });
    })->create();
