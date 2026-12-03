<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;

/** Login session cookie satu domain (keputusan #12), "ingat saya" 30 hari (keputusan #14, diubah Fai 26 Nov 2026). */
class AuthController extends Controller
{
    public function login(Request $request): JsonResponse
    {
        $data = $request->validate([
            'username' => ['required', 'string', 'max:30'],
            'password' => ['required', 'string'],
            'remember' => ['sometimes', 'boolean'],
        ]);

        $credentials = [
            'username' => mb_strtolower(trim($data['username'])),
            'password' => $data['password'],
            'is_active' => true,
        ];
        if (! Auth::attempt($credentials, (bool) ($data['remember'] ?? false))) {
            return response()->json(['error' => 'Username atau password salah'], 422);
        }

        $request->session()->regenerate();
        $user = $request->user();
        $user->forceFill(['last_login_at' => now()])->save();

        return response()->json(['user' => $user->toApi()]);
    }

    public function logout(Request $request): JsonResponse
    {
        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return response()->json(['ok' => true]);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json(['user' => $request->user()->toApi()]);
    }

    public function changePassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'current_password' => ['required', 'string'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
        ]);
        $user = $request->user();

        if (! Hash::check($data['current_password'], $user->password_hash)) {
            return response()->json(['error' => 'Password lama salah'], 422);
        }
        if (Hash::check($data['password'], $user->password_hash)) {
            return response()->json(['error' => 'Password baru harus beda dari yang lama'], 422);
        }

        $hadRemember = $request->hasCookie(Auth::guard('web')->getRecallerName());
        $user->forceFill([
            'password_hash' => Hash::make($data['password']),
            'must_change_password' => false,
        ])->save();

        // Perangkat lain diputus; perangkat ini tetap login (cookie "ingat saya" diterbitkan ulang).
        $user->endSessions(exceptSessionId: $request->session()->getId());
        Auth::login($user, $hadRemember);

        return response()->json(['user' => $user->fresh()->toApi()]);
    }

    /** Unggah foto profil untuk akun yang sedang login (semua role: CS, Admin, Owner). */
    public function uploadAvatar(Request $request): JsonResponse
    {
        $request->validate([
            'avatar' => ['required', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
        ]);

        $file = $request->file('avatar');
        $realPath = $file->getRealPath();
        $info = @getimagesize($realPath);
        if (! $info || $info[0] < 1 || $info[1] < 1) {
            return response()->json(['error' => 'File gambar tidak valid'], 422);
        }
        // Guard decompression bomb (sama dengan upload POS).
        if ($info[0] > 8000 || $info[1] > 8000 || ($info[0] * $info[1]) > 25_000_000) {
            return response()->json(['error' => 'Dimensi gambar terlalu besar (maks 8000px / 25MP)'], 422);
        }

        $src = @imagecreatefromstring((string) file_get_contents($realPath));
        if (! $src) {
            return response()->json(['error' => 'Gagal memproses gambar'], 422);
        }

        $sw = imagesx($src);
        $sh = imagesy($src);
        $side = min($sw, $sh);
        $sx = (int) floor(($sw - $side) / 2);
        $sy = (int) floor(($sh - $side) / 2);

        $dst = imagecreatetruecolor(256, 256);
        imagealphablending($dst, false);
        imagesavealpha($dst, true);
        $transparent = imagecolorallocatealpha($dst, 0, 0, 0, 127);
        imagefilledrectangle($dst, 0, 0, 256, 256, $transparent);
        imagecopyresampled($dst, $src, 0, 0, $sx, $sy, 256, 256, $side, $side);
        imagedestroy($src);

        $dir = public_path('images/avatars');
        if (! is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }

        $user = $request->user();
        $this->removeOldAvatar($user->avatar_path);

        $filename = sprintf('user-%d-%d.webp', $user->id, time());
        $fullPath = $dir.'/'.$filename;
        $saved = function_exists('imagewebp')
            ? @imagewebp($dst, $fullPath, 85)
            : @imagepng($dst, $fullPath);
        imagedestroy($dst);

        if (! $saved) {
            return response()->json(['error' => 'Gagal menyimpan foto profil'], 500);
        }

        $user->forceFill(['avatar_path' => '/images/avatars/'.$filename])->save();

        return response()->json(['user' => $user->fresh()->toApi()]);
    }

    /** Hapus foto profil akun yang sedang login (kembali ke inisial). */
    public function deleteAvatar(Request $request): JsonResponse
    {
        $user = $request->user();
        $this->removeOldAvatar($user->avatar_path);
        $user->forceFill(['avatar_path' => null])->save();

        return response()->json(['user' => $user->fresh()->toApi()]);
    }

    private function removeOldAvatar(?string $avatarPath): void
    {
        if (! $avatarPath || ! str_starts_with($avatarPath, '/images/avatars/')) {
            return;
        }
        $base = basename($avatarPath);
        $target = public_path('images/avatars/'.$base);
        if (is_file($target)) {
            @unlink($target);
        }
    }
}
