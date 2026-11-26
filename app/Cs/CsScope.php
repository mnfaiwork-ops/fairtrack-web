<?php

namespace App\Cs;

use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Order milik seorang CS: dia CS retensinya, atau CS New order itu ada di daftarnya pada hari bisnis
 * order tersebut (csNewScope.ts FT CS). Hari bisnis berakhir 14.00 WIB; Minggu pindah ke Senin.
 */
class CsScope
{
    public static function name(User $user): string
    {
        return $user->display_name ?: $user->username;
    }

    /** Hari bisnis order sebagai teks 'YYYY-MM-DD': berakhir 14.00 WIB, Minggu pindah ke Senin. */
    public static function businessDaySql(string $o = 'o'): string
    {
        $shifted = "(({$o}.order_at AT TIME ZONE 'Asia/Jakarta') + interval '10 hours')::date";

        return "to_char({$shifted} + CASE WHEN extract(dow FROM {$shifted}) = 0 THEN 1 ELSE 0 END, 'YYYY-MM-DD')";
    }

    /** Nama di kolom retensi milik CS ini, termasuk cs_alias. @return list<string> */
    public static function retentionNames(User $user): array
    {
        $name = self::name($user);

        return [$name, ...DB::table('cs_alias')->where('cs_name', $name)->pluck('alias')->all()];
    }

    /**
     * Order yang CS retensinya CS ini (nama akun atau cs_alias), tanpa peduli huruf besar dan spasi di
     * ujung: padanan CS_RETENTION_SCOPE FT CS 1.0.50. Di DB utama ada "c Tiara Santi" dan
     * "C Tiara Santi", "Cs Putri Melisa" dalam tiga bentuk. Memakai indeks orders_cs_retention_name_norm_index.
     *
     * @return array{0:string, 1:list<string>}
     */
    public static function retentionPredicate(User $user, string $o = 'o'): array
    {
        $names = array_values(array_unique(array_map(fn (string $n) => mb_strtolower(trim($n)), self::retentionNames($user))));
        $marks = implode(',', array_fill(0, count($names), '?'));
        $sql = "lower(trim({$o}.cs_retention_name)) IN ({$marks})";
        if ($brand = self::brandLock($user)) {
            $sql = "({$sql} AND {$o}.brand = ?)";
            $names[] = $brand;
        }

        return [$sql, $names];
    }

    /**
     * Order yang CS New-nya masuk daftar CS ini pada hari bisnis order, tanpa bagian retensi. Dipakai
     * cohort konversi: pembelian pertama milik CS New. 'FALSE' bila daftarnya kosong.
     *
     * @return array{0:string, 1:list<string>}
     */
    public static function csNewOrders(User $user, string $o = 'o'): array
    {
        $name = self::name($user);
        $names = DB::table('cs_new_list')->where('is_active', true)->where('cs_retention_name', $name)
            ->selectRaw('DISTINCT lower(trim(cs_new_name)) AS n')->pluck('n')->all();
        if (! $names) {
            return ['FALSE', []];
        }
        $marks = implode(',', array_fill(0, count($names), '?'));
        $sql = "(lower(trim({$o}.cs_new_name)) IN ({$marks}) AND ".self::csNewExists($o).')';
        $bindings = [...$names, $name];
        if ($brand = self::brandLock($user)) {
            $sql = "({$sql} AND {$o}.brand = ?)";
            $bindings[] = $brand;
        }

        return [$sql, $bindings];
    }

    private static function csNewExists(string $o): string
    {
        $day = self::businessDaySql($o);

        return "EXISTS (
            SELECT 1 FROM cs_new_list l
             WHERE l.is_active AND l.cs_retention_name = ?
               AND lower(trim(l.cs_new_name)) = lower(trim({$o}.cs_new_name))
               AND (l.brand IS NULL OR l.brand = 'both' OR l.brand = {$o}.brand)
               AND (l.valid_from IS NULL OR {$day} >= l.valid_from)
               AND (l.valid_until IS NULL OR {$day} <= l.valid_until))";
    }

    /** @return array{0:string, 1:list<string>} predikat SQL atas orders beralias $o + binding-nya */
    public static function orders(User $user, string $o = 'o'): array
    {
        $name = self::name($user);

        // Nama dimasukkan langsung sebagai daftar supaya Postgres memakai indeks, bukan memindai orders.
        $names = DB::table('cs_new_list')->where('is_active', true)->where('cs_retention_name', $name)
            ->selectRaw('DISTINCT lower(trim(cs_new_name)) AS n')->pluck('n')->all();
        // Nama lain di kolom retensi milik CS yang sama (cs_alias), mis. customer Mia dipegang Putri.
        [$retentionSql, $retention] = self::retentionPredicate($user, $o);
        if (! $names) {
            return [$retentionSql, $retention];
        }
        $marks = implode(',', array_fill(0, count($names), '?'));
        $csNewSql = "(lower(trim({$o}.cs_new_name)) IN ({$marks}) AND ".self::csNewExists($o).')';
        $csNewBindings = [...$names, $name];
        if ($brand = self::brandLock($user)) {
            $csNewSql = "({$csNewSql} AND {$o}.brand = ?)";
            $csNewBindings[] = $brand;
        }

        return ["({$retentionSql} OR {$csNewSql})", [...$retention, ...$csNewBindings]];
    }

    /**
     * Pelanggan milik seorang CS: punya order miliknya, ada di To Do-nya, atau dia yang menambahkan.
     * Di desktop batas ini otomatis, karena DB tiap CS hanya berisi data miliknya.
     *
     * @return array{0:string, 1:list<mixed>} predikat SQL atas customers beralias $c + binding-nya
     */
    public static function customers(User $user, string $c = 'c'): array
    {
        [$orders, $bindings] = self::orders($user);
        $sql = "({$c}.created_by = ?
            OR {$c}.id IN (SELECT o.customer_id FROM orders o WHERE {$orders})
            OR {$c}.id IN (SELECT tc.customer_id FROM todo_customers tc JOIN todos t ON t.id = tc.todo_id WHERE t.user_id = ?))";
        $params = [$user->id, ...$bindings, $user->id];
        if ($brand = self::brandLock($user)) {
            $sql = "({$sql} AND {$c}.brand = ?)";
            $params[] = $brand;
        }

        return [$sql, $params];
    }

    private static function brandLock(User $user): ?string
    {
        return $user->role === 'cs' ? $user->brand_scope : null;
    }

    public static function ownsCustomer(User $user, int $customerId): bool
    {
        [$scope, $bindings] = self::customers($user);

        return DB::selectOne("SELECT 1 AS ok FROM customers c WHERE c.id = ? AND {$scope}", [$customerId, ...$bindings]) !== null;
    }

    /** @param  list<int>  $ids */
    public static function ownsAllCustomers(User $user, array $ids): bool
    {
        $ids = array_values(array_unique($ids));
        [$scope, $bindings] = self::customers($user);
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $owned = DB::selectOne("SELECT count(*) AS n FROM customers c WHERE c.id IN ({$marks}) AND {$scope}", [...$ids, ...$bindings])->n;

        return (int) $owned === count($ids);
    }
}
