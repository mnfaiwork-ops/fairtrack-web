<?php

namespace App\Mcp\Support;

use App\Models\McpToken;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Laravel\Mcp\Response;

/**
 * Aturan bersama tool tulis MCP (Fase 2).
 * Hanya akun owner, dan lewat HTTP token wajib punya izin mcp:write. Transport stdio tidak punya akun,
 * jadi tool tulis tidak tersedia di sana. Setiap tool memakai pola pratinjau dulu: tanpa apply=true
 * tidak ada yang ditulis.
 */
final class McpWrite
{
    public const BRANDS = ['amura', 'reglow'];

    public static function user(): ?User
    {
        $user = app()->bound('request') ? request()->user() : null;

        return $user ?? auth()->user();
    }

    /** Lingkup tool tulis To Do: owner dengan mcp:write, atau owner/admin dengan mcp:todo. */
    public const SCOPE_TODO = 'todo';

    public static function allowed(?string $scope = null): bool
    {
        $user = self::user();
        if (! $user instanceof User || ! $user->is_active) {
            return false;
        }
        $token = app()->bound('request') ? request()->attributes->get('mcp_token') : null;
        $has = fn (string $ability) => ! $token instanceof McpToken || $token->hasAbility($ability);

        if ($user->role === 'owner' && $has(McpToken::ABILITY_WRITE)) {
            return true;
        }

        // Tanpa token (stdio) hanya owner; admin wajib token HTTP berizin mcp:todo.
        return $scope === self::SCOPE_TODO
            && in_array($user->role, ['owner', 'admin'], true)
            && $token instanceof McpToken
            && $token->hasAbility(McpToken::ABILITY_TODO);
    }

    public static function denied(?string $scope = null): ?Response
    {
        if (self::allowed($scope)) {
            return null;
        }

        return Response::error($scope === self::SCOPE_TODO
            ? 'Tool To Do hanya untuk owner (mcp:write) atau owner/admin dengan token MCP berizin mcp:todo.'
            : 'Tool tulis hanya untuk akun owner dengan token MCP berizin mcp:write.');
    }

    /** Admin dengan brand_scope hanya boleh menulis di brand-nya; owner bebas. */
    public static function brandDenied(string $brand): ?string
    {
        $user = self::user();
        if (! $user instanceof User || $user->role === 'owner' || $user->brand_scope === null || $user->brand_scope === '') {
            return null;
        }

        return $user->brand_scope === $brand ? null : "Akun ini hanya boleh menulis di brand {$user->brand_scope}, bukan {$brand}.";
    }

    public static function apply(mixed $value): bool
    {
        return $value === true || $value === 'true' || $value === 1 || $value === '1';
    }

    /**
     * Validasi daftar item; mengembalikan pesan error per baris (kosong bila semua lolos).
     *
     * @param  list<mixed>  $items
     * @return list<string>
     */
    public static function validateItems(array $items, array $rules): array
    {
        $errors = [];
        foreach ($items as $i => $item) {
            $v = Validator::make(is_array($item) ? $item : [], $rules);
            if ($v->fails()) {
                $errors[] = 'Baris '.($i + 1).': '.implode(' ', $v->errors()->all());
            }
        }

        return $errors;
    }

    /** Nama CS yang dikenal: nama akun CS aktif, alias, dan CS retensi di order 180 hari terakhir. */
    public static function knownCsNames(): array
    {
        $names = DB::table('users')->where('role', 'cs')->where('is_active', true)
            ->selectRaw('COALESCE(display_name, username) AS n')->pluck('n')->all();
        $names = [...$names, ...DB::table('cs_alias')->pluck('alias')->all()];
        $names = [...$names, ...DB::table('orders')
            ->whereNotNull('cs_retention_name')
            ->where('order_at', '>=', now()->subDays(180))
            ->distinct()->pluck('cs_retention_name')->all()];

        return array_values(array_unique(array_map(fn ($n) => mb_strtolower(trim((string) $n)), $names)));
    }

    /** Password sementara 12 karakter tanpa huruf yang mirip (l/1, O/0), wajib diganti saat login pertama. */
    public static function tempPassword(): string
    {
        $chars = 'abcdefghjkmnpqrstuvwxyz23456789';
        $out = 'Ft';
        for ($i = 0; $i < 10; $i++) {
            $out .= $chars[random_int(0, strlen($chars) - 1)];
        }

        return $out;
    }

    /** Hasil pratinjau atau hasil tulis dalam bentuk yang sama untuk semua tool tulis. */
    public static function result(bool $applied, array $changes, array $warnings = [], array $extra = []): Response
    {
        return Response::json([
            'applied' => $applied,
            'note' => $applied
                ? 'Perubahan sudah disimpan.'
                : 'Pratinjau saja, belum ada yang disimpan. Tunjukkan ke pengguna, lalu panggil lagi dengan apply=true setelah disetujui.',
            'change_count' => count($changes),
            'changes' => $changes,
            'warnings' => $warnings,
            ...$extra,
        ]);
    }
}
