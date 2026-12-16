<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Host chat publik (prioritas.*) hanya melayani halaman chat di /chat dan chat-api/*, dan chat-api/* hanya di host itu.
 * Jalur lain di host itu (termasuk /) milik toko Marketplace WA dan diarahkan web server ke aplikasi toko.
 * Lapisan kedua di belakang aturan web server: SPA dan /api/* FairTrack tidak boleh terbuka di sana.
 */
class ChatHost
{
    public function handle(Request $request, Closure $next): Response
    {
        $brand = config('chat.hosts')[mb_strtolower($request->getHost())] ?? null;
        if ($brand && $request->isMethod('GET') && $request->path() === 'chat') {
            return response()->view('chat', ['brand' => $brand])
                ->header('X-Frame-Options', 'DENY')
                ->header('X-Content-Type-Options', 'nosniff')
                ->header('Referrer-Policy', 'same-origin')
                ->header('Cache-Control', 'no-store, private');
        }
        abort_if(($brand !== null) !== $request->is('chat-api/*'), 404);

        return $next($request);
    }
}
