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
}
