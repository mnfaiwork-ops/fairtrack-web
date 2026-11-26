<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * Bearer token khusus REST API eksternal (/api/v1) untuk akun owner/admin.
 * Plain token berawalan fta_ dan hanya disimpan sebagai hash SHA-256 di token_hash.
 */
class ApiToken extends Model
{
    public const PREFIX = 'fta_';

    public const SCOPE_ALL_READ = 'api:read';

    public const SCOPE_KPI_READ = 'kpi:read';

    public const SCOPE_CS_READ = 'cs:read';

    public const SCOPE_ORDERS_READ = 'orders:read';

    public const SCOPE_CUSTOMERS_READ = 'customers:read';

    public const SCOPE_STOCK_READ = 'stock:read';

    public const SCOPE_SYNC_READ = 'sync:read';

    public const VALID_SCOPES = [
        self::SCOPE_ALL_READ,
        self::SCOPE_KPI_READ,
        self::SCOPE_CS_READ,
        self::SCOPE_ORDERS_READ,
        self::SCOPE_CUSTOMERS_READ,
        self::SCOPE_STOCK_READ,
        self::SCOPE_SYNC_READ,
    ];

    public const VALID_BRANDS = ['amura', 'reglow'];

    public $timestamps = false;

    protected $fillable = [
        'user_id',
        'name',
        'token_hash',
        'scopes',
        'brand_scope',
        'rate_limit',
        'allowed_ips',
        'last_used_at',
        'expires_at',
        'revoked_at',
        'created_at',
    ];

    protected $hidden = ['token_hash'];

    protected $casts = [
        'scopes' => 'array',
        'allowed_ips' => 'array',
        'rate_limit' => 'integer',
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
     * @param  list<string>  $scopes
     * @param  list<string>|null  $allowedIps
     * @return array{0: self, 1: string}
     */
    public static function issue(
        User $user,
        string $name,
        array $scopes = [self::SCOPE_ALL_READ],
        ?string $brandScope = null,
        int $rateLimit = 120,
        ?Carbon $expiresAt = null,
        ?array $allowedIps = null,
    ): array {
        $plain = self::PREFIX.bin2hex(random_bytes(24));

        $token = self::create([
            'user_id' => $user->id,
            'name' => trim($name),
            'token_hash' => self::hashPlain($plain),
            'scopes' => array_values(array_unique($scopes)),
            'brand_scope' => $brandScope,
            'rate_limit' => max(1, min(5000, $rateLimit)),
            'allowed_ips' => $allowedIps ? array_values(array_unique($allowedIps)) : null,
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

    public function hasScope(string $scope): bool
    {
        $scopes = $this->scopes ?? [];

        return in_array(self::SCOPE_ALL_READ, $scopes, true) || in_array($scope, $scopes, true);
    }

    public function allowsBrand(string $brand): bool
    {
        return $this->brand_scope === null || $this->brand_scope === $brand;
    }

    public function allowsIp(?string $ip): bool
    {
        if (empty($this->allowed_ips)) {
            return true;
        }

        return $ip !== null && in_array($ip, $this->allowed_ips, true);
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
