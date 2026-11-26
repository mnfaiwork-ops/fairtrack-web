<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('manage_cs_alias')]
#[Description('Atur alias CS: nama lain di kolom CS retensi order yang milik akun CS yang sama (mis. ejaan lama). cs_name = nama tampilan akun CS. add: tambah alias; remove_ids: hapus alias per id. Tanpa apply=true hanya pratinjau.')]
class ManageCsAliasTool extends WriteTool
{
    protected function toolName(): string
    {
        return 'manage_cs_alias';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $add = array_values((array) ($request->get('add') ?? []));
        $ids = array_values(array_unique(array_map('intval', (array) ($request->get('remove_ids') ?? []))));
        if (($add === [] && $ids === []) || count($add) > 100 || count($ids) > 100) {
            return Response::error('Isi add dan/atau remove_ids, masing-masing maks 100.');
        }
        $errors = McpWrite::validateItems($add, [
            'cs_name' => ['required', 'string', 'max:200'],
            'alias' => ['required', 'string', 'max:200'],
        ]);
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $accounts = DB::table('users')->where('role', 'cs')
            ->selectRaw('COALESCE(display_name, username) AS n')->pluck('n')->all();
        $changes = [];
        $warnings = [];
        $inserts = [];
        foreach ($ids as $id) {
            $row = DB::table('cs_alias')->find($id);
            $row ? $changes[] = ['action' => 'hapus', 'id' => $id, 'cs_name' => $row->cs_name, 'alias' => $row->alias]
                : $warnings[] = "Alias id {$id} tidak ditemukan, dilewati.";
        }
        foreach ($add as $item) {
            $cs = trim($item['cs_name']);
            $alias = trim($item['alias']);
            if (! in_array($cs, $accounts, true)) {
                $warnings[] = "\"{$cs}\" bukan nama tampilan akun CS mana pun; alias tidak akan terpakai sampai ada akun dengan nama itu.";
            }
            $exists = DB::table('cs_alias')->where(['cs_name' => $cs, 'alias' => $alias])->exists();
            $changes[] = ['action' => $exists ? 'sama' : 'tambah', 'cs_name' => $cs, 'alias' => $alias];
            if (! $exists) {
                $inserts[] = ['cs_name' => $cs, 'alias' => $alias, 'created_at' => now()];
            }
        }

        if ($apply) {
            DB::transaction(function () use ($ids, $inserts) {
                if ($ids) {
                    DB::table('cs_alias')->whereIn('id', $ids)->delete();
                }
                if ($inserts) {
                    DB::table('cs_alias')->insertOrIgnore($inserts);
                }
            });
        }

        return McpWrite::result($apply, $changes, array_values(array_unique($warnings)));
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'add' => $schema->array()->items($schema->object([
                'cs_name' => $schema->string()->required()->description('Nama tampilan akun CS.'),
                'alias' => $schema->string()->required()->description('Nama lain di kolom CS retensi order.'),
            ]))->max(100),
            'remove_ids' => $schema->array()->items($schema->integer())->max(100),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
