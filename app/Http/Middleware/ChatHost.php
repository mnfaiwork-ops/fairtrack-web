<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Host chat publik (prioritas.*) hanya melayani chat-api/*, dan chat-api/* hanya dilayani di host itu.
 * Lapisan kedua di belakang aturan web server: SPA dan /api/* FairTrack tidak boleh terbuka di sana.
 */
class ChatHost
{
    public function handle(Request $request, Closure $next): Response
    {
        $isChatHost = isset(config('chat.hosts')[mb_strtolower($request->getHost())]);
        abort_if($isChatHost !== $request->is('chat-api/*'), 404);

        return $next($request);
    }
}
