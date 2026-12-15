<?php

namespace App\Chat;

use App\Models\User;
use Illuminate\Support\Facades\DB;

/** Menentukan CS tujuan chat baru: CS retensi dari order terakhir nomor itu di brand yang sama. */
class ChatRouter
{
    /** CS aktif yang cocok dengan order terakhir yang punya nama CS, atau null (masuk antrean Lead). */
    public static function lastCs(string $brand, string $phone): ?User
    {
        $order = DB::table('orders')->where('brand', $brand)->where('customer_phone', $phone)
            ->whereRaw("coalesce(trim(cs_retention_name), trim(cs_new_name), '') <> ''")
            ->orderByDesc('order_at')->orderByDesc('id')->first(['cs_retention_name', 'cs_new_name']);
        if (! $order) {
            return null;
        }

        $name = trim((string) $order->cs_retention_name);
        if ($name === '') {
            $name = (string) DB::table('cs_new_list')->where('is_active', true)
                ->whereRaw('lower(trim(cs_new_name)) = ?', [mb_strtolower(trim((string) $order->cs_new_name))])
                ->value('cs_retention_name');
        }

        return self::csByName($name, $brand);
    }

    public static function isOnline(User $user): bool
    {
        return DB::table('chat_cs_presence')->where('user_id', $user->id)
            ->where('seen_at', '>', now()->subSeconds(config('chat.online_seconds')))->exists();
    }

    public static function canServe(User $user, string $brand): bool
    {
        return $user->role === 'cs' && $user->is_active && ($user->brand_scope === null || $user->brand_scope === $brand);
    }

    /** Nama di order bisa nama akun atau alias (cs_alias), dengan huruf besar dan spasi yang berbeda. */
    private static function csByName(string $name, string $brand): ?User
    {
        $name = mb_strtolower(trim($name));
        if ($name === '') {
            return null;
        }
        $canonical = DB::table('cs_alias')->whereRaw('lower(trim(alias)) = ?', [$name])->value('cs_name');
        $name = $canonical ? mb_strtolower(trim($canonical)) : $name;

        return User::where('role', 'cs')->where('is_active', true)
            ->whereRaw("lower(trim(coalesce(nullif(display_name, ''), username))) = ?", [$name])
            ->orderBy('id')->get()
            ->first(fn (User $u) => self::canServe($u, $brand));
    }
}
