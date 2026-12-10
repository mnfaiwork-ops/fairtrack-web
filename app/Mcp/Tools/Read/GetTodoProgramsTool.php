<?php

namespace App\Mcp\Tools\Read;

use App\Http\Controllers\LeadTodoProgramController;
use App\Mcp\Support\McpAudit;
use App\Mcp\Support\McpWrite;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\Support\Facades\DB;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tool;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

/**
 * Tabel To Do Program tidak dibuka untuk role fairtrack_lead_ro, jadi tool ini membaca lewat koneksi
 * utama dengan query tetap milik Control Room Lead. Atribusi order dihitung tanpa menandai reordered.
 */
#[Name('get_todo_programs')]
#[Description('Baca To Do Program seperti di To Do Control Room Lead. Tanpa program_id: daftar program (status aktif/selesai/semua, filter brand dan nama) dengan jumlah CS, customer, sudah dichat, dibalas, order lagi, eskalasi terbuka. Dengan program_id: ringkasan program, progres per CS (todo_id, total, dichat, dibalas, Pesan 2 jatuh tempo/terlambat, order lagi, omzet atribusi, aktif hari ini), posisi customer per status alur, hal yang perlu perhatian (eskalasi, CS terlambat/belum aktif/tertinggal), efektivitas naskah, dan isi naskah. Tambah customer_filter untuk daftar customer (maks 50 per halaman).')]
#[IsReadOnly]
class GetTodoProgramsTool extends Tool
{
    private const FILTERS = ['all', 'belum', 'due', 'overdue', 'waiting', 'replied', 'done', 'escalated'];

    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();

        try {
            $scopeBrand = $this->scopeBrand();
            $programId = $request->get('program_id');
            $controller = app(LeadTodoProgramController::class);

            if ($programId === null || $programId === '') {
                $brand = $request->get('brand');
                if ($scopeBrand !== null) {
                    $brand = $scopeBrand;
                }
                $http = HttpRequest::create('/', 'GET', array_filter([
                    'status' => $request->get('status') ?? 'aktif',
                    'brand' => $brand,
                    'q' => $request->get('q'),
                    'page' => $request->get('page'),
                ], fn ($v) => $v !== null && $v !== ''));
                $data = $controller->index($http)->getData(true);
                McpAudit::record('get_todo_programs', $args, $started, count($data['programs']));

                return Response::json($data);
            }

            $programId = (int) $programId;
            $brand = DB::table('todo_programs')->where('id', $programId)->value('brand');
            if ($brand === null) {
                return Response::error("Program #{$programId} tidak ditemukan.");
            }
            if ($scopeBrand !== null && $scopeBrand !== $brand) {
                return Response::error("Akun ini hanya boleh melihat program brand {$scopeBrand}.");
            }

            $data = $controller->controlRoomData($programId, false);
            $data['scripts_text'] = DB::table('todo_program_scripts')->where('program_id', $programId)
                ->orderBy('code')->orderBy('step_no')->get(['code', 'angle', 'step_no', 'body'])->all();
            if (($data['summary']['pending_reorder_marks'] ?? 0) > 0) {
                $data['note'] = 'Ada customer yang sudah order lagi tetapi belum ditandai reordered. Tanda itu terisi saat Control Room dibuka di web.';
            }

            $filter = $request->get('customer_filter');
            if ($filter !== null && $filter !== '') {
                if (! in_array($filter, self::FILTERS, true)) {
                    return Response::error('customer_filter harus salah satu: '.implode(', ', self::FILTERS).'.');
                }
                $http = HttpRequest::create('/', 'GET', array_filter([
                    'filter' => $filter,
                    'todo_id' => $request->get('todo_id'),
                    'script_code' => $request->get('script_code'),
                    'q' => $request->get('q'),
                    'page' => $request->get('page'),
                ], fn ($v) => $v !== null && $v !== ''));
                $data['customers'] = $controller->programCustomers($http, $programId)->getData(true);
            }

            McpAudit::record('get_todo_programs', $args, $started, count($data['by_cs']));

            return Response::json($data);
        } catch (HttpExceptionInterface $e) {
            McpAudit::record('get_todo_programs', $args, $started, null, $e->getMessage());

            return Response::error($e->getMessage() ?: 'Program tidak ditemukan.');
        } catch (\Throwable $e) {
            McpAudit::record('get_todo_programs', $args, $started, null, $e->getMessage());

            return Response::error('Gagal membaca program: '.$e->getMessage());
        }
    }

    /** Admin dengan brand_scope hanya melihat brand-nya. */
    private function scopeBrand(): ?string
    {
        $user = McpWrite::user();
        if ($user === null || $user->role === 'owner' || $user->brand_scope === null || $user->brand_scope === '') {
            return null;
        }

        return $user->brand_scope;
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'program_id' => $schema->integer()->description('Kosong = daftar program. Isi = detail Control Room program itu.'),
            'status' => $schema->string()->enum(['aktif', 'selesai', 'semua'])->description('Untuk daftar. Default aktif.'),
            'brand' => $schema->string()->enum(McpWrite::BRANDS)->description('Untuk daftar. Kosong = semua brand.'),
            'q' => $schema->string()->description('Daftar: cari nama program. Detail + customer_filter: cari nama/HP customer.'),
            'page' => $schema->integer()->description('Halaman daftar program (20 per halaman) atau daftar customer (50 per halaman).'),
            'customer_filter' => $schema->string()->enum(self::FILTERS)->description('Detail saja: tampilkan daftar customer. belum = belum dichat, due = Pesan 2 jatuh tempo, overdue = terlambat, waiting = menunggu balasan, replied = dibalas, done = selesai (order lagi/tidak respon/dead), escalated = pernah minta bantuan, all = semua.'),
            'todo_id' => $schema->integer()->description('Detail + customer_filter: hanya customer milik satu CS (todo_id dari by_cs).'),
            'script_code' => $schema->string()->description('Detail + customer_filter: hanya customer dengan kode naskah ini.'),
        ];
    }
}
