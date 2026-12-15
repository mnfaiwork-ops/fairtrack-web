<?php

namespace App\Http\Middleware;

use App\Lead\QueryCache;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Setelah request tulis yang berhasil (POST/PUT/PATCH/DELETE, status 2xx), hasil gateway Lead yang
 * tersimpan tidak dipakai lagi, supaya halaman Lead langsung menampilkan data yang baru disimpan.
 * Gateway baca sendiri (POST /api/lead/query) dan login/logout dikecualikan.
 *
 * Tulisan akun CS (simpan onboarding, follow up, tracker) membuang cache paling sering sekali per menit:
 * dengan 15 CS aktif, membuang di setiap simpan membuat cache Lead hampir selalu kosong (uji beban 25 Nov 2026).
 * Akibatnya halaman Lead bisa terlambat maksimal 1 menit menampilkan input CS.
 */
class InvalidateLeadQueryCache
{
    private const READ_ONLY = ['api/lead/query', 'api/auth/*', 'api/chat/*', 'chat-api/*'];

    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        if (! $request->isMethodSafe() && $response->isSuccessful() && ! $request->is(...self::READ_ONLY)) {
            if ($request->user()?->role === 'cs') {
                QueryCache::invalidateThrottled();
            } else {
                QueryCache::invalidate();
            }
        }

        return $response;
    }
}
