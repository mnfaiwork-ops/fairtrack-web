<?php

namespace App\Models;

use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Support\Facades\DB;

/**
 * Akun FairTrack Web (Spec bagian 5). Menggantikan lead_users (Lead) + accounts (CS).
 * Role: owner | admin | cs — hierarki di EnsureRole middleware.
 * brand_scope NULL = brand-agnostic (keputusan #5: Lead tetap handle Amura & Reglow).
 */
class User extends Authenticatable
{
    public const ROLES = ['owner', 'admin', 'cs'];

    public $timestamps = false;

    /** Kolom hash di skema FairTrack bernama password_hash, bukan password bawaan Laravel. */
    protected $authPasswordName = 'password_hash';

    protected $fillable = [
        'username', 'password_hash', 'display_name', 'avatar_path', 'role', 'brand_scope', 'is_active',
        'must_change_password',
    ];

    protected $hidden = ['password_hash', 'remember_token'];

    protected $casts = [
        'is_active' => 'boolean',
        'must_change_password' => 'boolean',
        'last_login_at' => 'datetime',
        'created_at' => 'datetime',
    ];

    /** Username tidak membedakan huruf besar/kecil: selalu disimpan lowercase (keputusan #17). */
    public function setUsernameAttribute(?string $value): void
    {
        $this->attributes['username'] = $value === null ? null : mb_strtolower(trim($value));
    }

    public function isOwner(): bool
    {
        return $this->role === 'owner';
    }

    /**
     * Owner mengelola admin + cs; admin hanya mengelola cs (PRD bagian role).
     * Tidak ada yang mengelola akun owner atau dirinya sendiri lewat API.
     */
    public function canManage(User $target): bool
    {
        if ($target->is($this) || $target->role === 'owner') {
            return false;
        }

        return match ($this->role) {
            'owner' => true,
            'admin' => $target->role === 'cs',
            default => false,
        };
    }

    /** Role yang boleh dibuat akun ini lewat API. Owner hanya lewat artisan (keputusan #13). */
    public function creatableRoles(): array
    {
        return match ($this->role) {
            'owner' => ['admin', 'cs'],
            'admin' => ['cs'],
            default => [],
        };
    }

    /**
     * Putus semua sesi login akun ini (tabel sessions + token "ingat saya"). Dipakai saat
     * ganti/reset password dan nonaktifkan akun. Hapus baris sessions hanya berlaku untuk
     * driver database; untuk driver lain, ganti password tetap memutus sesi lewat
     * AuthenticateSession dan akun nonaktif ditolak EnsureRole di setiap request.
     */
    public function endSessions(?string $exceptSessionId = null): void
    {
        DB::table('sessions')
            ->where('user_id', $this->id)
            ->when($exceptSessionId, fn ($q) => $q->where('id', '!=', $exceptSessionId))
            ->delete();
        DB::table('mcp_tokens')
            ->where('user_id', $this->id)
            ->whereNull('revoked_at')
            ->update(['revoked_at' => now()]);
        DB::table('api_tokens')
            ->where('user_id', $this->id)
            ->whereNull('revoked_at')
            ->update(['revoked_at' => now()]);
        $this->forceFill(['remember_token' => null])->save();
    }

    public function toApi(): array
    {
        return [
            'id' => $this->id,
            'username' => $this->username,
            'display_name' => $this->display_name,
            'avatar_path' => $this->avatar_path,
            'role' => $this->role,
            'brand_scope' => $this->brand_scope,
            'is_active' => $this->is_active,
            'must_change_password' => $this->must_change_password,
            'last_login_at' => $this->last_login_at?->toIso8601String(),
        ];
    }
}
