<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * Token akses MCP HTTP (Bearer) untuk akun owner/admin.
 * Plain token tidak pernah disimpan — hanya SHA-256 hash di token_hash.
 */
class McpToken extends Model
{
    public const PREFIX = 'ftm_';

    public const ABILITY_READ = 'mcp:read';

    public const ABILITY_WRITE = 'mcp:write';

    /** Izin tulis terbatas pada tool To Do (assign, kelola customer, tautkan ke program). Boleh untuk owner dan admin (Lead). */
    public const ABILITY_TODO = 'mcp:todo';

    public const VALID_ABILITIES = [self::ABILITY_READ, self::ABILITY_WRITE, self::ABILITY_TODO];

    public $timestamps = false;

    protected $fillable = [
        'user_id', 'name', 'token_hash', 'abilities', 'last_used_at', 'expires_at', 'revoked_at', 'created_at',
    ];

    protected $hidden = ['token_hash'];

    protected $casts = [
        'abilities' => 'array',
        'last_used_at' => 'datetime',
        'expires_at' => 'datetime',
        'revoked_at' => 'datetime',
        'created_at' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public static function hashPlain(string $plain): string
    {
        return hash('sha256', $plain);
    }

    /**
     * Buat token baru untuk user; mengembalikan [model, plainToken].
     *
     * @param  list<string>  $abilities
     * @return array{0: self, 1: string}
     */
    public static function issue(User $user, string $name, array $abilities = [self::ABILITY_READ], ?Carbon $expiresAt = null): array
    {
        $plain = self::PREFIX.bin2hex(random_bytes(24));

        $token = self::create([
            'user_id' => $user->id,
            'name' => trim($name),
            'token_hash' => self::hashPlain($plain),
            'abilities' => array_values(array_unique($abilities)),
            'expires_at' => $expiresAt,
            'created_at' => now(),
        ]);

        return [$token, $plain];
    }

    public static function findValid(string $plain): ?self
    {
        if ($plain === '' || ! str_starts_with($plain, self::PREFIX)) {
            return null;
        }

        $token = self::with('user')
            ->where('token_hash', self::hashPlain($plain))
            ->first();

        if (! $token || $token->isRevoked() || $token->isExpired()) {
            return null;
        }

        return $token;
    }

    public function isRevoked(): bool
    {
        return $this->revoked_at !== null;
    }

    public function isExpired(): bool
    {
        return $this->expires_at !== null && $this->expires_at->isPast();
    }

    public function hasAbility(string $ability): bool
    {
        return in_array($ability, $this->abilities ?? [], true);
    }

    public function revoke(): void
    {
        if ($this->revoked_at === null) {
            $this->forceFill(['revoked_at' => now()])->save();
        }
    }

    public function touchLastUsed(): void
    {
        $this->forceFill(['last_used_at' => now()])->saveQuietly();
    }
}
