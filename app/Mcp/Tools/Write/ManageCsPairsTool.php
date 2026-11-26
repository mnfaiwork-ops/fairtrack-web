<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('manage_cs_pairs')]
#[Description('Atur pasangan CS New ke CS Retensi (sama dengan Pengaturan > Pasangan CS). add: pasangan baru; pasangan aktif lama milik CS New yang sama otomatis dinonaktifkan. deactivate_ids: nonaktifkan pasangan per id. Tanpa apply=true hanya pratinjau.')]
class ManageCsPairsTool extends WriteTool
{
    private const PLACEHOLDER = '(belum ada CS New)';

    protected function toolName(): string
    {
        return 'manage_cs_pairs';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $add = array_values((array) ($request->get('add') ?? []));
        $ids = array_values(array_unique(array_map('intval', (array) ($request->get('deactivate_ids') ?? []))));
        if (($add === [] && $ids === []) || count($add) > 100 || count($ids) > 100) {
            return Response::error('Isi add dan/atau deactivate_ids, masing-masing maks 100.');
        }
        $errors = McpWrite::validateItems($add, [
            'cs_new_name' => ['required', 'string', 'max:200'],
            'cs_retention_name' => ['required', 'string', 'max:200'],
            'brand' => ['nullable', Rule::in(McpWrite::BRANDS)],
        ]);
        if ($errors) {
            return Response::error(implode("\n", $errors));
        }

        $known = McpWrite::knownCsNames();
        $changes = [];
        $warnings = [];
        foreach ($ids as $id) {
            $row = DB::table('cs_new_mappings')->find($id);
            if (! $row) {
                $warnings[] = "Pasangan id {$id} tidak ditemukan, dilewati.";
            } elseif (! $row->is_active) {
                $warnings[] = "Pasangan id {$id} sudah nonaktif.";
            } else {
                $changes[] = ['action' => 'nonaktifkan', 'id' => $id, 'cs_new_name' => $row->cs_new_name, 'cs_retention_name' => $row->cs_retention_name, 'brand' => $row->brand];
            }
        }
        foreach ($add as $item) {
            $new = trim($item['cs_new_name']);
            $ret = trim($item['cs_retention_name']);
            if (! in_array(mb_strtolower($ret), $known, true)) {
                $warnings[] = "CS retensi \"{$ret}\" tidak cocok dengan akun CS, alias, atau CS retensi di order 180 hari terakhir. Cek ejaan.";
            }
            $replaced = $new === self::PLACEHOLDER ? collect() : DB::table('cs_new_mappings')
                ->where('cs_new_name', $new)->where('is_active', true)->get(['id', 'cs_retention_name']);
            $changes[] = [
                'action' => 'tambah', 'cs_new_name' => $new, 'cs_retention_name' => $ret, 'brand' => $item['brand'] ?? null,
                'replaces' => $replaced->map(fn ($r) => ['id' => $r->id, 'cs_retention_name' => $r->cs_retention_name])->all(),
            ];
        }

        if ($apply) {
            DB::transaction(function () use ($ids, $add) {
                if ($ids) {
                    DB::table('cs_new_mappings')->whereIn('id', $ids)->update(['is_active' => false]);
                }
                foreach ($add as $item) {
                    $new = trim($item['cs_new_name']);
                    if ($new !== self::PLACEHOLDER) {
                        DB::table('cs_new_mappings')->where('cs_new_name', $new)->where('is_active', true)->update(['is_active' => false]);
                    }
                    DB::table('cs_new_mappings')->insert([
                        'cs_new_name' => $new, 'cs_retention_name' => trim($item['cs_retention_name']), 'brand' => $item['brand'] ?? null,
                    ]);
                }
            });
        }

        return McpWrite::result($apply, $changes, array_values(array_unique($warnings)));
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'add' => $schema->array()->items($schema->object([
                'cs_new_name' => $schema->string()->required()->description('Nama CS New persis seperti di data.'),
                'cs_retention_name' => $schema->string()->required()->description('Nama CS Retensi persis seperti di data.'),
                'brand' => $schema->string()->enum(McpWrite::BRANDS),
            ]))->max(100),
            'deactivate_ids' => $schema->array()->items($schema->integer())->max(100)->description('Id pasangan yang dinonaktifkan (lihat tabel cs_new_mappings).'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
