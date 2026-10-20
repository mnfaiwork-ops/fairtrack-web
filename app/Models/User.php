<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Akun FairTrack Web (Spec bagian 5). Menggantikan lead_users (Lead) + accounts (CS).
 * Role: owner | admin | cs — hierarki di EnsureRole middleware.
 * brand_scope NULL = brand-agnostic (keputusan #5: Lead tetap handle Amura & Reglow).
 */
class User extends Model
{
    public $timestamps = false;

    protected $fillable = [
        'username', 'password_hash', 'display_name', 'role', 'brand_scope', 'is_active',
    ];

    protected $hidden = ['password_hash'];

    protected $casts = [
        'is_active' => 'boolean',
        'last_login_at' => 'datetime',
        'created_at' => 'datetime',
    ];

    public function isOwner(): bool
    {
        return $this->role === 'owner';
    }
}
