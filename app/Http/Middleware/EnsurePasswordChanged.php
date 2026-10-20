<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Akun dengan password sementara (dibuat/di-reset admin) hanya boleh memakai endpoint
 * auth (me, logout, ganti password) sampai passwordnya diganti (keputusan #16).
 * Dipasang setelah role:..., jadi user di sini selalu sudah login.
 */
class EnsurePasswordChanged
{
    public function handle(Request $request, Closure $next): Response
    {
        if ($request->user()?->must_change_password) {
            return response()->json([
                'error' => 'Ganti password sementara dulu sebelum lanjut',
                'code' => 'must_change_password',
            ], 403);
        }

        return $next($request);
    }
}
