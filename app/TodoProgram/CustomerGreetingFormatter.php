<?php

namespace App\TodoProgram;

/**
 * Sanitasi nama panggilan customer untuk placeholder [nama] pada naskah program.
 */
class CustomerGreetingFormatter
{
    private const HONORIFICS = [
        'ibu', 'ibuk', 'bu', 'bunda', 'bund', 'mbak', 'mba', 'kak', 'ka',
        'hj', 'hjh', 'dr', 'drg', 'dra', 'ny', 'nyonya', 'bpk', 'bapak', 'pak',
    ];

    private const BUSINESS_WORDS = [
        'toko', 'tk', 'salon', 'butik', 'cell', 'store', 'shop', 'mart',
        'warung', 'klinik', 'apotek', 'cv', 'pt',
    ];

    /**
     * @return array{name: ?string, needs_check: bool, flag: ?string}
     */
    public static function format(?string $rawName): array
    {
        $raw = trim((string) $rawName);
        if ($raw === '') {
            return ['name' => null, 'needs_check' => true, 'flag' => 'Cek panggilan'];
        }

        $startsWithBapak = (bool) preg_match('/^(?:bpk|bapak|pak)(?:\.|\s|$)/i', $raw);

        // Ambil bagian sebelum pemisah / ( , ; [
        $head = preg_split('/[\/(,;\[]/', $raw, 2)[0] ?? '';
        // Hapus angka, tanda kutip, dan titik dua
        $cleaned = preg_replace('/[0-9"\'\`:]+/u', ' ', $head) ?? '';
        // Ganti tanda baca pemisah kata dengan spasi
        $cleaned = preg_replace('/[._\-]+/u', ' ', $cleaned) ?? '';

        $tokens = preg_split('/\s+/u', trim($cleaned)) ?: [];
        $kept = [];
        $leading = true;

        foreach ($tokens as $tok) {
            $letters = preg_replace('/[^\p{L}]/u', '', $tok) ?? '';
            if ($letters === '') {
                continue;
            }
            $lower = mb_strtolower($letters);

            // Hapus gelar di awal (atau jika berdiri sendiri)
            if ($leading && in_array($lower, self::HONORIFICS, true)) {
                continue;
            }
            // Hapus kata tempat/usaha umum
            if (in_array($lower, self::BUSINESS_WORDS, true)) {
                continue;
            }

            $leading = false;
            $kept[] = $letters;
        }

        // Jika masih tersisa token tunggal yang ternyata gelar
        if (count($kept) === 1 && in_array(mb_strtolower($kept[0]), self::HONORIFICS, true)) {
            $kept = [];
        }

        $name = implode(' ', $kept);
        $letterLen = mb_strlen(str_replace(' ', '', $name));

        if ($name === '' || $letterLen <= 2) {
            return ['name' => null, 'needs_check' => true, 'flag' => 'Cek panggilan'];
        }

        return [
            'name' => $name,
            'needs_check' => $startsWithBapak,
            'flag' => $startsWithBapak ? 'Cek panggilan' : null,
        ];
    }

    /**
     * Render template naskah dengan [nama] yang sudah disanitasi dan [nama CS].
     *
     * @return array{body: string, flag: ?string}
     */
    public static function renderTemplate(string $template, ?string $rawCustomerName, string $csName): array
    {
        $fmt = self::format($rawCustomerName);
        $shortCs = TodoProgramSupport::shortCsName($csName);

        $body = str_ireplace('[nama CS]', $shortCs, $template);

        if ($fmt['name'] !== null) {
            $body = str_ireplace('[nama]', $fmt['name'], $body);
        } else {
            // Hapus [nama] beserta spasi sebelumnya agar tidak ada spasi ganda atau spasi sebelum koma/tanda seru
            $body = (string) preg_replace('/\s*\[nama\]/i', '', $body);
            $body = (string) preg_replace('/[ \t]+([,!.?])/', '$1', $body);
            $body = (string) preg_replace('/[ \t]{2,}/', ' ', $body);
            $body = ltrim($body);
        }

        return [
            'body' => $body,
            'flag' => $fmt['flag'],
        ];
    }
}
