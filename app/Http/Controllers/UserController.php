<?php

namespace App\Http\Controllers;

use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;

/**
 * Manajemen akun (Spec bagian 5): owner kelola admin + cs, admin kelola cs saja.
 * Akun baru dan hasil reset memakai password sementara yang wajib diganti (keputusan #16).
 */
class UserController extends Controller
{
    public const USERNAME_RULE = 'regex:/^[a-z0-9._-]{3,30}$/';

    public function index(): JsonResponse
    {
        $users = User::query()->orderBy('role')->orderBy('username')->get();

        return response()->json(['users' => $users->map->toApi()->values()]);
    }

    public function store(Request $request): JsonResponse
    {
        $actor = $request->user();
        if (is_string($username = $request->input('username'))) {
            $request->merge(['username' => mb_strtolower(trim($username))]);
        }
        $data = $request->validate([
            'username' => ['required', 'string', self::USERNAME_RULE, Rule::unique('users', 'username')],
            'display_name' => ['nullable', 'string', 'max:100'],
            'role' => ['required', Rule::in($actor->creatableRoles())],
            'password' => ['required', 'string', 'min:8'],
            // Satu CS memegang satu brand penuh (keputusan Fai 26 Nov 2026); admin tetap lintas brand.
            'brand_scope' => ['nullable', 'required_if:role,cs', Rule::in(['amura', 'reglow'])],
        ], [
            'brand_scope.required_if' => 'Pilih brand untuk akun CS.',
            'username.regex' => 'Username 3–30 karakter: huruf kecil, angka, titik, strip, garis bawah.',
            'username.unique' => 'Username sudah dipakai.',
            'role.in' => 'Kamu tidak boleh membuat akun dengan role ini.',
        ]);

        $user = User::create([
            'username' => $data['username'],
            'display_name' => $data['display_name'] ?? null,
            'role' => $data['role'],
            'brand_scope' => $data['role'] === 'cs' ? $data['brand_scope'] : null,
            'password_hash' => Hash::make($data['password']),
            'is_active' => true,
            'must_change_password' => true,
        ]);

        return response()->json(['user' => $user->fresh()->toApi()], 201);
    }

    public function resetPassword(Request $request, User $user): JsonResponse
    {
        if ($denied = $this->denyUnlessManageable($request, $user)) {
            return $denied;
        }
        $data = $request->validate(['password' => ['required', 'string', 'min:8']]);

        $user->forceFill([
            'password_hash' => Hash::make($data['password']),
            'must_change_password' => true,
        ])->save();
        $user->endSessions();

        return response()->json(['user' => $user->fresh()->toApi()]);
    }

    public function deactivate(Request $request, User $user): JsonResponse
    {
        if ($denied = $this->denyUnlessManageable($request, $user)) {
            return $denied;
        }
        $user->forceFill(['is_active' => false])->save();
        $user->endSessions();

        return response()->json(['user' => $user->fresh()->toApi()]);
    }

    public function activate(Request $request, User $user): JsonResponse
    {
        if ($denied = $this->denyUnlessManageable($request, $user)) {
            return $denied;
        }
        $user->forceFill(['is_active' => true])->save();

        return response()->json(['user' => $user->fresh()->toApi()]);
    }

    private function denyUnlessManageable(Request $request, User $target): ?JsonResponse
    {
        if ($request->user()->canManage($target)) {
            return null;
        }

        return response()->json(['error' => 'Tidak boleh mengelola akun ini'], 403);
    }
}
