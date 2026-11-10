<?php

namespace App\Everpro;

use RuntimeException;

/**
 * Format encrypted_data callback Everpro, dari contoh Go di developer.everpro.id/chat:
 * base64 standar dari [nonce 12 byte][ciphertext][tag GCM 16 byte], AES-256-GCM tanpa AAD,
 * kunci = SHA-256 dari teks encryption key. Docs tidak menulis panjang nonce dan tag; keduanya
 * bawaan Go (12 dan 16). Kalau uji asli berbeda, cukup ubah kelas ini.
 */
class EverproCrypto
{
    private const NONCE = 12;

    private const TAG = 16;

    private const CIPHER = 'aes-256-gcm';

    /** @return array<string, mixed> */
    public static function decrypt(string $encrypted, string $encryptionKey): array
    {
        $raw = base64_decode($encrypted, true);
        if ($raw === false || strlen($raw) <= self::NONCE + self::TAG) {
            throw new RuntimeException('bad_encoding');
        }
        $plain = openssl_decrypt(
            substr($raw, self::NONCE, -self::TAG), self::CIPHER, hash('sha256', $encryptionKey, true),
            OPENSSL_RAW_DATA, substr($raw, 0, self::NONCE), substr($raw, -self::TAG)
        );
        if ($plain === false) {
            throw new RuntimeException('decrypt_failed');
        }
        $data = json_decode($plain, true);
        if (! is_array($data)) {
            throw new RuntimeException('bad_json');
        }

        return $data;
    }

    /** Kebalikan decrypt. Everpro tidak mendokumentasikannya; dipakai test dan uji curl. */
    public static function encrypt(array $data, string $encryptionKey): string
    {
        $nonce = random_bytes(self::NONCE);
        $cipher = openssl_encrypt(json_encode($data), self::CIPHER, hash('sha256', $encryptionKey, true), OPENSSL_RAW_DATA, $nonce, $tag, '', self::TAG);

        return base64_encode($nonce.$cipher.$tag);
    }

    public static function sign(string $rawBody, string $callbackKey): string
    {
        return hash_hmac('sha256', $rawBody, $callbackKey);
    }
}
