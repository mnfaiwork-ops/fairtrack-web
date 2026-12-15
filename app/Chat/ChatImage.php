<?php

namespace App\Chat;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

/**
 * Foto di Chat Prioritas. File dari customer tidak pernah disimpan apa adanya: dibaca ulang dengan GD lalu
 * ditulis sebagai WebP baru, jadi EXIF (termasuk lokasi), skrip tersisip, dan format aneh ikut terbuang.
 * File disimpan di disk privat dan hanya keluar lewat endpoint yang sudah memeriksa pemilik percakapan.
 */
class ChatImage
{
    public const MAX_KB = 1024;

    private const MAX_SIDE = 1600;

    private const MAX_PIXELS = 25_000_000;

    private const TYPES = [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP];

    /** @return string|null path relatif di disk privat, atau null bila file bukan foto yang bisa dipakai */
    public static function store(UploadedFile $file, int $conversationId): ?string
    {
        $info = @getimagesize($file->getRealPath());
        if (! $info || ! in_array($info[2], self::TYPES, true) || $info[0] * $info[1] > self::MAX_PIXELS) {
            return null;
        }
        $source = match ($info[2]) {
            IMAGETYPE_JPEG => @imagecreatefromjpeg($file->getRealPath()),
            IMAGETYPE_PNG => @imagecreatefrompng($file->getRealPath()),
            default => @imagecreatefromwebp($file->getRealPath()),
        };
        if (! $source) {
            return null;
        }

        if ($info[2] === IMAGETYPE_JPEG && function_exists('exif_read_data')) {
            $source = self::upright($source, (int) (@exif_read_data($file->getRealPath())['Orientation'] ?? 1));
        }
        $width = imagesx($source);
        $height = imagesy($source);
        $scale = min(1, self::MAX_SIDE / max($width, $height));
        if ($scale < 1) {
            $source = imagescale($source, (int) round($width * $scale), (int) round($height * $scale)) ?: $source;
        }
        imagepalettetotruecolor($source);

        ob_start();
        imagewebp($source, null, 82);
        $bytes = ob_get_clean();

        $path = "chat/{$conversationId}/".Str::random(40).'.webp';
        Storage::disk('local')->put($path, $bytes);

        return $path;
    }

    public static function respond(string $path): Response
    {
        abort_unless(Storage::disk('local')->exists($path), 404);

        return Storage::disk('local')->response($path, null, [
            'Content-Type' => 'image/webp',
            'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
            'Cache-Control' => 'private, max-age=3600',
        ]);
    }

    public static function purge(int $conversationId): void
    {
        Storage::disk('local')->deleteDirectory("chat/{$conversationId}");
    }

    private static function upright(\GdImage $image, int $orientation): \GdImage
    {
        $rotated = match ($orientation) {
            3 => imagerotate($image, 180, 0),
            6 => imagerotate($image, -90, 0),
            8 => imagerotate($image, 90, 0),
            default => $image,
        };

        return $rotated ?: $image;
    }
}
