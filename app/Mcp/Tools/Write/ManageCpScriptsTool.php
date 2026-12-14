<?php

namespace App\Mcp\Tools\Write;

use App\Cs\CpScripts;
use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

/**
 * Naskah WA CP1/CP2 Onboarding dan Follow Up, sama dengan halaman Lead "Naskah CP" (khusus web, T16).
 */
#[Name('manage_cp_scripts')]
#[Description('Baca atau ubah naskah WA CS untuk CP1 (stage 0) dan CP2 (stage 15) di halaman Onboarding dan Follow Up, sama dengan halaman Lead "Naskah CP". action: list (semua naskah satu brand plus efektivitas per set: dipakai, dibalas, closing, repeat 14 hari), upsert (tambah/ubah naskah satu set brand + jalur + stage per kode; naskah tidak pernah dihapus, pakai active=false untuk menyembunyikan dari CS). Penanda yang boleh: [nama], [produk], [resi], [cs]. Tanpa apply=true hanya pratinjau.')]
class ManageCpScriptsTool extends WriteTool
{
    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'manage_cp_scripts';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $v = Validator::make($request->all(), [
            'action' => ['required', 'in:list,upsert'],
            'brand' => ['required', Rule::in(CpScripts::BRANDS)],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }
        $brand = (string) $request->get('brand');
        if ($msg = McpWrite::brandDenied($brand)) {
            return Response::error($msg);
        }

        return $request->get('action') === 'list' ? $this->list($brand) : $this->upsert($request, $brand, $apply);
    }

    private function list(string $brand): Response
    {
        $eff = [];
        foreach (CpScripts::JALUR as $j) {
            foreach (CpScripts::STAGES as $s) {
                $eff["{$j}/{$s}"] = CpScripts::effectiveness($brand, $j, $s);
            }
        }

        return Response::json(['brand' => $brand, 'scripts' => CpScripts::forBrand($brand), 'effectiveness' => $eff]);
    }

    private function upsert(Request $request, string $brand, bool $apply): Response
    {
        $v = Validator::make($request->all(), [
            'jalur' => ['required', Rule::in(CpScripts::JALUR)],
            'stage' => ['required', 'integer', Rule::in(CpScripts::STAGES)],
            'scripts' => ['required', 'array', 'min:1', 'max:20'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }
        $scripts = array_values((array) $request->get('scripts'));
        $errors = McpWrite::validateItems($scripts, [
            'code' => ['required', 'string', 'max:20', 'regex:/^[A-Za-z0-9-]+$/'],
            'angle' => ['nullable', 'string', 'max:255'],
            'body' => ['required', 'string', 'max:2000'],
            'active' => ['nullable', 'boolean'],
            'sort' => ['nullable', 'integer', 'min:0', 'max:100'],
        ]);
        foreach ($scripts as $i => $sc) {
            if ($bad = CpScripts::unknownTags((string) ($sc['body'] ?? ''))) {
                $errors[] = 'Baris '.($i + 1).': penanda tidak dikenal ['.implode('], [', $bad).']. Pakai [nama], [produk], [resi], atau [cs].';
            }
        }
        if ($errors !== []) {
            return Response::error(implode("\n", $errors));
        }

        $jalur = (string) $request->get('jalur');
        $stage = (int) $request->get('stage');
        $existing = collect(CpScripts::forBrand($brand))
            ->filter(fn ($r) => $r->jalur === $jalur && $r->stage === $stage)
            ->keyBy('code');

        $changes = [];
        $warnings = [];
        foreach ($scripts as $sc) {
            $code = mb_strtoupper(trim((string) $sc['code']));
            $old = $existing->get($code);
            $active = (bool) ($sc['active'] ?? true);
            $same = $old && $old->body === trim((string) $sc['body']) && $old->angle === ($sc['angle'] ?? null) && $old->active === $active;
            $changes[] = array_filter([
                'code' => $code,
                'aksi' => $old === null ? 'baru' : ($same ? 'sama' : 'ubah'),
                'body_lama' => $old && ! $same ? $old->body : null,
                'body_baru' => $same ? null : trim((string) $sc['body']),
                'active' => $active,
            ], fn ($x) => $x !== null);
            if (! str_contains((string) $sc['body'], '[nama]')) {
                $warnings[] = "{$code} tidak memakai [nama].";
            }
        }

        if ($apply) {
            CpScripts::upsert($brand, $jalur, $stage, $scripts, McpWrite::user()?->id);
        }

        return McpWrite::result($apply, $changes, $warnings, ['brand' => $brand, 'jalur' => $jalur, 'stage' => $stage]);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'action' => $schema->string()->enum(['list', 'upsert'])->required(),
            'brand' => $schema->string()->enum(CpScripts::BRANDS)->required(),
            'jalur' => $schema->string()->enum(CpScripts::JALUR)->description('upsert: onboarding atau follow_ups.'),
            'stage' => $schema->integer()->description('upsert: 0 = CP1, 15 = CP2.'),
            'scripts' => $schema->array()->items($schema->object([
                'code' => $schema->string()->max(20)->required()->description('Kode naskah, mis. CP1-A.'),
                'angle' => $schema->string()->max(255)->description('Judul pendek naskah, mis. Kabar resi.'),
                'body' => $schema->string()->required()->description('Isi naskah. Penanda [nama], [produk], [resi], [cs].'),
                'active' => $schema->boolean()->description('false = disembunyikan dari CS. Default true.'),
                'sort' => $schema->integer()->description('Urutan tampil, kecil di atas.'),
            ]))->max(20)->description('upsert: naskah yang ditambah atau ditimpa per kode.'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan.'),
        ];
    }
}
