<?php

namespace App\TodoProgram;

use Illuminate\Support\Carbon;

/**
 * Konstanta dan utilitas bersama untuk To Do Program (CS dan Lead).
 */
class TodoProgramSupport
{
    public const DEFAULT_STATUSES = [
        ['key' => 'belum', 'label' => 'Belum dichat', 'sort' => 1, 'is_terminal' => false],
        ['key' => 'p1_sent', 'label' => 'Sudah kirim Pesan 1', 'sort' => 2, 'is_terminal' => false],
        ['key' => 'replied', 'label' => 'Dibalas - konsultasi', 'sort' => 3, 'is_terminal' => false],
        ['key' => 'p2_sent', 'label' => 'Sudah kirim Pesan 2', 'sort' => 4, 'is_terminal' => false],
        ['key' => 'reordered', 'label' => 'Order lagi', 'sort' => 5, 'is_terminal' => true],
        ['key' => 'no_response', 'label' => 'Tidak respon', 'sort' => 6, 'is_terminal' => true],
        ['key' => 'dead', 'label' => 'Dead / tidak cocok', 'sort' => 7, 'is_terminal' => true],
    ];

    public const DEFAULT_STEPS = [
        ['step_no' => 1, 'label' => 'Pesan 1', 'offset_days' => 0],
        ['step_no' => 2, 'label' => 'Pesan 2', 'offset_days' => 3],
    ];

    /** Pemetaan nama tab pendek di xlsx ke nama akun FT. */
    public const TAB_NAME_ALIASES = [
        'asiah' => 'Siti Asiah',
        'dwi' => 'Dwi Lestari',
        'maudy' => 'Maudy Fitri Fazriani',
        'melisa' => 'Melisa',
        'nurul' => 'Nurul Khadijah',
        'putri' => 'Putri Fauziah',
        'tia' => 'Fetiya Rahmawati',
    ];

    public static function todayWib(): string
    {
        return Carbon::now('Asia/Jakarta')->toDateString();
    }

    /** Nomor HP tanpa awalan 0, 62, atau +62 (hanya digit). */
    public static function phoneKey(?string $phone): string
    {
        $digits = preg_replace('/\D/', '', (string) $phone);
        if ($digits === '' || $digits === null) {
            return '';
        }

        return (string) preg_replace('/^(62|0)/', '', $digits);
    }

    /** @return list<string> */
    public static function phoneVariants(string $key): array
    {
        return ["0{$key}", "62{$key}", "+62{$key}", $key];
    }

    /** Isi placeholder [nama] dan [nama CS] di template naskah (dengan sanitasi nama panggilan). */
    public static function renderScript(string $template, ?string $customerName, string $csName): string
    {
        return CustomerGreetingFormatter::renderTemplate($template, $customerName, $csName)['body'];
    }

    /** Ambil nama panggilan CS untuk naskah (mis. Siti Asiah -> Asiah, Dwi Lestari -> Dwi). */
    public static function shortCsName(string $displayName): string
    {
        $trimmed = trim($displayName);
        if ($trimmed === '') {
            return 'CS';
        }
        $parts = preg_split('/\s+/', $trimmed) ?: [$trimmed];
        if (count($parts) >= 2 && mb_strtolower($parts[0]) === 'siti') {
            return $parts[1];
        }

        return $parts[0];
    }
}
