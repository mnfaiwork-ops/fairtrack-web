<?php

namespace App\Http\Middleware;

use App\Models\McpToken;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Autentikasi Bearer token untuk endpoint MCP HTTP (/mcp).
 * Hanya akun owner dan admin yang aktif dengan ability sesuai yang diizinkan.
 */
class AuthenticateMcpToken
{
    public function handle(Request $request, Closure $next, string $ability = McpToken::ABILITY_READ): Response
    {
        $plain = (string) $request->bearerToken();
        $token = McpToken::findValid($plain);

        if (! $token) {
            return response()->json(['error' => 'Token MCP tidak valid, dicabut, atau sudah kedaluwarsa'], 401);
        }

        $user = $token->user;
        if (! $user || ! $user->is_active) {
            return response()->json(['error' => 'Akun tidak aktif'], 403);
        }

        if (! in_array($user->role, ['owner', 'admin'], true)) {
            return response()->json(['error' => 'Akses MCP hanya untuk owner atau admin'], 403);
        }

        if ($user->must_change_password) {
            return response()->json([
                'error' => 'Password sementara harus diganti terlebih dahulu',
                'code' => 'must_change_password',
            ], 403);
        }

        if (! $token->hasAbility($ability)) {
            return response()->json(['error' => "Token tidak memiliki izin {$ability}"], 403);
        }

        $token->touchLastUsed();
        $request->setUserResolver(static fn () => $user);
        $request->attributes->set('mcp_token', $token);

        return $next($request);
    }
}
