<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use App\Models\User;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsDestructive;

#[Name('reset_account_passwords')]
#[Description('Reset password akun admin atau CS ke password sementara buatan server (wajib diganti saat login berikutnya). Semua sesi, cookie ingat saya, dan token akun itu diputus. Akun owner tidak bisa. Maks 30 akun. Tanpa apply=true hanya pratinjau.')]
#[IsDestructive]
class ResetAccountPasswordsTool extends WriteTool
{
    protected function toolName(): string
    {
        return 'reset_account_passwords';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $names = array_values(array_unique(array_map(
            fn ($u) => mb_strtolower(trim((string) $u)), (array) ($request->get('usernames') ?? [])
        )));
        if ($names === [] || count($names) > 30) {
            return Response::error('usernames wajib berisi 1 sampai 30 username.');
        }

        $actor = McpWrite::user();
        $users = User::whereIn('username', $names)->get()->keyBy('username');
        $errors = [];
        foreach ($names as $n) {
            $u = $users->get($n);
            if (! $u) {
                $errors[] = "Akun {$n} tidak ditemukan.";
            } elseif (! $actor->canManage($u)) {
                $errors[] = "Akun {$n} tidak boleh direset lewat MCP (owner atau akun sendiri).";
            }
        }
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $changes = [];
        $warnings = [];
        foreach ($names as $n) {
            $u = $users[$n];
            $changes[] = [
                'action' => 'reset', 'username' => $n, 'display_name' => $u->display_name, 'role' => $u->role,
                'is_active' => (bool) $u->is_active, 'last_login_at' => $u->last_login_at?->toIso8601String(),
            ];
            if (! $u->is_active) {
                $warnings[] = "Akun {$n} nonaktif; password direset tapi akun tetap tidak bisa login sampai diaktifkan di Pengaturan > Akun.";
            }
        }

        if (! $apply) {
            return McpWrite::result(false, $changes, $warnings);
        }

        $credentials = DB::transaction(function () use ($names, $users) {
            $out = [];
            foreach ($names as $n) {
                $password = McpWrite::tempPassword();
                $u = $users[$n];
                $u->forceFill(['password_hash' => Hash::make($password), 'must_change_password' => true])->save();
                $u->endSessions();
                $out[] = ['username' => $n, 'display_name' => $u->display_name, 'temp_password' => $password];
            }

            return $out;
        });

        return McpWrite::result(true, $changes, $warnings, [
            'credentials' => $credentials,
            'credentials_note' => 'Password sementara hanya tampil sekali. Kirim ke pemilik akun lewat jalur pribadi; sistem memaksa ganti password saat login.',
        ]);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'usernames' => $schema->array()->items($schema->string())->min(1)->max(30)->required(),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = reset, hanya setelah pengguna setuju.'),
        ];
    }
}
