<?php

namespace App\Http\Controllers;

use App\Models\ApiToken;
use App\Models\McpToken;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Manajemen Bearer token REST API (/api/v1) dan MCP (/mcp) di Pengaturan.
 * Khusus akun Owner (role:owner + password.changed).
 */
class OwnerTokenController extends Controller
{
    public function index(): JsonResponse
    {
        $eligibleUsers = User::query()
            ->whereIn('role', ['owner', 'admin'])
            ->where('is_active', true)
            ->where('must_change_password', false)
            ->orderByRaw("CASE role WHEN 'owner' THEN 0 ELSE 1 END")
            ->orderBy('username')
            ->get(['id', 'username', 'display_name', 'role'])
            ->map(fn (User $u) => [
                'id' => $u->id,
                'username' => $u->username,
                'display_name' => $u->display_name,
                'role' => $u->role,
            ])->values();

        $apiTokens = ApiToken::with('user:id,username,display_name,role')
            ->orderByDesc('id')
            ->get()
            ->map(fn (ApiToken $t) => $this->formatApiToken($t))
            ->values();

        $mcpTokens = McpToken::with('user:id,username,display_name,role')
            ->orderByDesc('id')
            ->get()
            ->map(fn (McpToken $t) => $this->formatMcpToken($t))
            ->values();

        return response()->json([
            'users' => $eligibleUsers,
            'api_tokens' => $apiTokens,
            'mcp_tokens' => $mcpTokens,
        ]);
    }

    public function storeApi(Request $request): JsonResponse
    {
        $data = $request->validate([
            'user_id' => ['required', 'integer'],
            'name' => ['required', 'string', 'max:120'],
            'scopes' => ['nullable', 'array', 'min:1'],
            'scopes.*' => ['string', Rule::in(ApiToken::VALID_SCOPES)],
            'brand_scope' => ['nullable', 'in:amura,reglow'],
            'rate_limit' => ['nullable', 'integer', 'min:1', 'max:5000'],
            'days' => ['nullable', 'integer', 'min:0', 'max:3650'],
            'allowed_ips' => ['nullable', 'array', 'max:50'],
            'allowed_ips.*' => ['string', 'ip'],
        ]);

        $target = $this->resolveEligibleUser((int) $data['user_id']);
        $days = (int) ($data['days'] ?? 90);
        $expiresAt = $days > 0 ? now()->addDays($days) : null;
        $scopes = $data['scopes'] ?? [ApiToken::SCOPE_ALL_READ];
        $ips = isset($data['allowed_ips']) && count($data['allowed_ips']) > 0
            ? array_values(array_unique($data['allowed_ips']))
            : null;

        [$token, $plain] = ApiToken::issue(
            $target,
            $data['name'],
            $scopes,
            $data['brand_scope'] ?? null,
            (int) ($data['rate_limit'] ?? 120),
            $expiresAt,
            $ips,
        );
        $token->load('user:id,username,display_name,role');

        return response()->json([
            'token' => $this->formatApiToken($token),
            'plain_token' => $plain,
        ], 201)->header('Cache-Control', 'no-store, private');
    }

    public function revokeApi(int $token): JsonResponse
    {
        $record = ApiToken::findOrFail($token);
        $record->revoke();
        $record->load('user:id,username,display_name,role');

        return response()->json(['token' => $this->formatApiToken($record)]);
    }

    public function storeMcp(Request $request): JsonResponse
    {
        $data = $request->validate([
            'user_id' => ['required', 'integer'],
            'name' => ['required', 'string', 'max:120'],
            'abilities' => ['nullable', 'array', 'min:1'],
            'abilities.*' => ['string', Rule::in(McpToken::VALID_ABILITIES)],
            'days' => ['nullable', 'integer', 'min:0', 'max:3650'],
        ]);

        $target = $this->resolveEligibleUser((int) $data['user_id']);
        $days = (int) ($data['days'] ?? 90);
        $expiresAt = $days > 0 ? now()->addDays($days) : null;
        $abilities = $data['abilities'] ?? [McpToken::ABILITY_READ];
        abort_if(
            in_array(McpToken::ABILITY_WRITE, $abilities, true) && $target->role !== 'owner',
            422,
            'Izin tulis MCP hanya untuk akun owner'
        );
        // Endpoint /mcp selalu meminta mcp:read, jadi token tulis ikut membawa izin baca.
        if (array_intersect([McpToken::ABILITY_WRITE, McpToken::ABILITY_TODO], $abilities) !== []) {
            $abilities = array_values(array_unique([...$abilities, McpToken::ABILITY_READ]));
        }

        [$token, $plain] = McpToken::issue($target, $data['name'], $abilities, $expiresAt);
        $token->load('user:id,username,display_name,role');

        return response()->json([
            'token' => $this->formatMcpToken($token),
            'plain_token' => $plain,
        ], 201)->header('Cache-Control', 'no-store, private');
    }

    public function revokeMcp(int $token): JsonResponse
    {
        $record = McpToken::findOrFail($token);
        $record->revoke();
        $record->load('user:id,username,display_name,role');

        return response()->json(['token' => $this->formatMcpToken($record)]);
    }

    private function resolveEligibleUser(int $userId): User
    {
        $user = User::find($userId);
        abort_unless($user, 422, 'Akun tidak ditemukan');
        abort_unless($user->is_active, 422, 'Akun tidak aktif');
        abort_unless(in_array($user->role, ['owner', 'admin'], true), 422, 'Token hanya boleh untuk akun owner atau admin');
        abort_if($user->must_change_password, 422, 'Akun masih memakai password sementara');

        return $user;
    }

    private function formatApiToken(ApiToken $t): array
    {
        return [
            'id' => $t->id,
            'user_id' => $t->user_id,
            'username' => $t->user?->username,
            'display_name' => $t->user?->display_name,
            'role' => $t->user?->role,
            'name' => $t->name,
            'scopes' => $t->scopes ?? [],
            'brand_scope' => $t->brand_scope,
            'rate_limit' => $t->rate_limit,
            'allowed_ips' => $t->allowed_ips,
            'status' => $t->isRevoked() ? 'revoked' : ($t->isExpired() ? 'expired' : 'active'),
            'last_used_at' => $t->last_used_at?->toIso8601String(),
            'expires_at' => $t->expires_at?->toIso8601String(),
            'revoked_at' => $t->revoked_at?->toIso8601String(),
            'created_at' => $t->created_at?->toIso8601String(),
        ];
    }

    private function formatMcpToken(McpToken $t): array
    {
        return [
            'id' => $t->id,
            'user_id' => $t->user_id,
            'username' => $t->user?->username,
            'display_name' => $t->user?->display_name,
            'role' => $t->user?->role,
            'name' => $t->name,
            'abilities' => $t->abilities ?? [],
            'status' => $t->isRevoked() ? 'revoked' : ($t->isExpired() ? 'expired' : 'active'),
            'last_used_at' => $t->last_used_at?->toIso8601String(),
            'expires_at' => $t->expires_at?->toIso8601String(),
            'revoked_at' => $t->revoked_at?->toIso8601String(),
            'created_at' => $t->created_at?->toIso8601String(),
        ];
    }
}
