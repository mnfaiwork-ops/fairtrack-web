<?php

namespace App\Mcp\Tools\Write;

use App\Http\Controllers\UserController;
use App\Mcp\Support\McpWrite;
use App\Models\User;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('create_accounts')]
#[Description('Buat akun admin (Lead) atau CS. Server membuat password sementara; pemilik akun wajib menggantinya saat login pertama. Untuk CS, display_name harus sama dengan nama CS retensi di order supaya datanya terhubung, dan brand_scope wajib. Maks 30 akun. Tanpa apply=true hanya pratinjau; password hanya muncul sekali setelah apply.')]
class CreateAccountsTool extends WriteTool
{
    protected function toolName(): string
    {
        return 'create_accounts';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $items = array_values((array) ($request->get('items') ?? []));
        if ($items === [] || count($items) > 30) {
            return Response::error('items wajib berisi 1 sampai 30 akun.');
        }
        foreach ($items as &$item) {
            if (is_array($item) && is_string($item['username'] ?? null)) {
                $item['username'] = mb_strtolower(trim($item['username']));
            }
        }
        unset($item);
        $errors = McpWrite::validateItems($items, [
            'username' => ['required', 'string', UserController::USERNAME_RULE, Rule::unique('users', 'username')],
            'display_name' => ['required', 'string', 'max:100'],
            'role' => ['required', Rule::in(['admin', 'cs'])],
            'brand_scope' => ['nullable', 'required_if:role,cs', Rule::in(McpWrite::BRANDS)],
        ]);
        $usernames = array_column($items, 'username');
        foreach (array_unique(array_diff_assoc($usernames, array_unique($usernames))) as $dup) {
            $errors[] = "Username {$dup} dipakai lebih dari sekali.";
        }
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $known = McpWrite::knownCsNames();
        $activeCs = DB::table('users')->where('role', 'cs')->where('is_active', true)
            ->selectRaw('lower(trim(COALESCE(display_name, username))) AS n')->pluck('n')->all();
        $changes = [];
        $warnings = [];
        foreach ($items as $item) {
            $name = trim($item['display_name']);
            $isCs = $item['role'] === 'cs';
            if ($isCs && ! in_array(mb_strtolower($name), $known, true)) {
                $warnings[] = "CS \"{$name}\": nama ini tidak ada di CS retensi order 180 hari terakhir, jadi datanya belum akan terhubung. Samakan ejaannya atau tambah alias.";
            }
            if ($isCs && in_array(mb_strtolower($name), $activeCs, true)) {
                $warnings[] = "CS \"{$name}\": sudah ada akun CS aktif dengan nama yang sama; dua akun akan melihat data yang sama.";
            }
            $changes[] = [
                'action' => 'buat', 'username' => $item['username'], 'display_name' => $name,
                'role' => $item['role'], 'brand_scope' => $isCs ? $item['brand_scope'] : null,
            ];
        }

        if (! $apply) {
            return McpWrite::result(false, $changes, $warnings);
        }

        $created = DB::transaction(function () use ($changes) {
            $out = [];
            foreach ($changes as $c) {
                $password = McpWrite::tempPassword();
                User::create([
                    'username' => $c['username'], 'display_name' => $c['display_name'], 'role' => $c['role'],
                    'brand_scope' => $c['brand_scope'], 'password_hash' => Hash::make($password),
                    'is_active' => true, 'must_change_password' => true,
                ]);
                $out[] = ['username' => $c['username'], 'display_name' => $c['display_name'], 'role' => $c['role'], 'temp_password' => $password];
            }

            return $out;
        });

        return McpWrite::result(true, $changes, $warnings, [
            'credentials' => $created,
            'credentials_note' => 'Password sementara hanya tampil sekali. Kirim ke pemilik akun lewat jalur pribadi; sistem memaksa ganti password saat login pertama.',
        ]);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'items' => $schema->array()->items($schema->object([
                'username' => $schema->string()->required()->description('3-30 karakter: huruf kecil, angka, titik, strip, garis bawah.'),
                'display_name' => $schema->string()->required()->description('Untuk CS: sama persis dengan nama CS retensi di order.'),
                'role' => $schema->string()->enum(['admin', 'cs'])->required()->description('admin = Lead; cs = CS.'),
                'brand_scope' => $schema->string()->enum(McpWrite::BRANDS)->description('Wajib untuk CS.'),
            ]))->min(1)->max(30)->required(),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = buat akun, hanya setelah pengguna setuju.'),
        ];
    }
}
