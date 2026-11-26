<?php

namespace App\Http\Middleware;

use App\Models\ApiToken;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Symfony\Component\HttpFoundation\Response;

/**
 * Autentikasi Bearer token (fta_...) untuk REST API eksternal (/api/v1).
 * Tanpa sesi/cookie, memverifikasi masa aktif user, role owner/admin, must_change_password,
 * IP allowlist, scope endpoint, dan batasan brand_scope, lalu mencatat log audit ke ext_api.
 */
class AuthenticateApiToken
{
    public function handle(Request $request, Closure $next, string $requiredScope = ApiToken::SCOPE_ALL_READ): Response
    {
        $request->headers->set('Accept', 'application/json');
        $started = microtime(true);
        $ipFailKey = 'ext-api-invalid|'.$request->ip();

        if (RateLimiter::tooManyAttempts($ipFailKey, 30)) {
            return response()->json(['error' => 'Terlalu banyak percobaan token tidak valid, coba lagi nanti'], 429);
        }

        $plain = (string) $request->bearerToken();
        $token = ApiToken::findValid($plain);

        if (! $token) {
            RateLimiter::hit($ipFailKey, 60);

            return response()->json(['error' => 'API token tidak valid, dicabut, atau sudah kedaluwarsa'], 401);
        }

        $user = $token->user;
        if (! $user || ! $user->is_active) {
            return response()->json(['error' => 'Akun pemilik token tidak aktif'], 403);
        }

        if (! in_array($user->role, ['owner', 'admin'], true)) {
            return response()->json(['error' => 'Akses REST API hanya untuk akun owner atau admin'], 403);
        }

        if ($user->must_change_password) {
            return response()->json([
                'error' => 'Password sementara akun pemilik token harus diganti terlebih dahulu',
                'code' => 'must_change_password',
            ], 403);
        }

        if (! $token->allowsIp($request->ip())) {
            Log::channel('ext_api')->warning('ext_api.denied_ip', [
                'token_id' => $token->id,
                'user' => $user->username,
                'ip' => $request->ip(),
                'path' => $request->path(),
            ]);

            return response()->json(['error' => 'Alamat IP tidak diizinkan untuk token ini'], 403);
        }

        if ($requiredScope !== 'none' && ! $token->hasScope($requiredScope)) {
            return response()->json(['error' => "Token tidak memiliki scope {$requiredScope}"], 403);
        }

        // Kunci brand jika token dibatasi ke satu brand tertentu.
        if ($token->brand_scope !== null) {
            // input() membaca body JSON juga: controller membaca brand lewat input(), jadi cek di sumber yang sama.
            $reqBrand = $request->input('brand');
            if (is_string($reqBrand) && $reqBrand !== '' && $reqBrand !== 'all' && mb_strtolower(trim($reqBrand)) !== $token->brand_scope) {
                return response()->json(['error' => 'Token ini hanya diizinkan untuk brand '.ucfirst($token->brand_scope)], 403);
            }
        }

        $token->touchLastUsed();
        $request->setUserResolver(static fn () => $user);
        $request->attributes->set('api_token', $token);

        $response = $next($request);

        Log::channel('ext_api')->info('ext_api.call', [
            'token_id' => $token->id,
            'token_name' => $token->name,
            'user' => $user->username,
            'ip' => $request->ip(),
            'method' => $request->method(),
            'path' => $request->path(),
            'query' => $this->summarizeQuery($request->query()),
            'status' => $response->getStatusCode(),
            'ms' => round((microtime(true) - $started) * 1000, 1),
        ]);

        return $response;
    }

    /** @param array<string, mixed> $query */
    private function summarizeQuery(array $query): array
    {
        $out = [];
        foreach ($query as $k => $v) {
            if (is_scalar($v) || $v === null) {
                $s = (string) ($v ?? '');
                $out[(string) $k] = mb_strlen($s) > 120 ? mb_substr($s, 0, 120).'…' : $v;
            }
        }

        return $out;
    }
}
