<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Role guard per endpoint (Spec bagian 5). Daftar role yang lolos diberikan sebagai
 * parameter: ->middleware('role:admin') artinya admin DAN owner (owner lolos semua).
 *
 * Hierarki: owner > admin > cs. requireRole('cs') = semua role login;
 * requireRole('admin') = admin + owner; requireRole('owner') = owner saja.
 */
class EnsureRole
{
    private const LEVEL = ['cs' => 1, 'admin' => 2, 'owner' => 3];

    public function handle(Request $request, Closure $next, string $minimumRole): Response
    {
        $user = $request->user();
        if (! $user || ! $user->is_active) {
            return response()->json(['error' => 'Belum login'], 401);
        }
        $userLevel = self::LEVEL[$user->role] ?? 0;
        $requiredLevel = self::LEVEL[$minimumRole] ?? 99;
        if ($userLevel < $requiredLevel) {
            return response()->json(['error' => 'Tidak punya akses'], 403);
        }

        return $next($request);
    }
}
