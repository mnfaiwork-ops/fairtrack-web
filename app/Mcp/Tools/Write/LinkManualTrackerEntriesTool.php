<?php

namespace App\Mcp\Tools\Write;

use App\Cs\ManualEntryLinker;
use App\Mcp\Support\McpWrite;
use App\Models\User;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

/**
 * Rapikan entri manual Daily Report lama: entri untuk customer yang saat itu punya CP jatuh tempo
 * dipindah menjadi tanda CP tersebut, lalu entri manualnya dihapus supaya tidak terhitung dua kali.
 * Aturan pencocokan sama dengan saat CS menyimpan entri baru (ManualEntryLinker).
 */
#[Name('link_manual_tracker_entries')]
#[Description('Hubungkan entri manual Daily Report lama ke checkpoint Onboarding/Follow Up (CP1, CP2, CP4, CP5). Entri dengan customer yang pada tanggal entri punya CP jatuh tempo dan belum dikerjakan menjadi tanda CP itu (channel, status kontak, catatan, jam, CS ikut), lalu entri manualnya dihapus agar tidak dobel. Satu entri ke satu CP, yang jatuh tempo paling awal. Entri tanpa customer_id atau tanpa CP cocok tidak diubah. Saring dengan date_from/date_to (tanggal entri WIB) dan cs. Tanpa apply=true hanya pratinjau.')]
class LinkManualTrackerEntriesTool extends WriteTool
{
    private const MAX_ENTRIES = 3000;

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function toolName(): string
    {
        return 'link_manual_tracker_entries';
    }

    protected function run(Request $request, bool $apply): Response
    {
        $v = Validator::make($request->all(), [
            'brand' => ['required', 'in:'.implode(',', McpWrite::BRANDS)],
            'date_from' => ['required', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:date_from'],
            'cs' => ['nullable', 'string', 'max:200'],
        ]);
        if ($v->fails()) {
            return Response::error(implode("\n", $v->errors()->all()));
        }
        $brand = (string) $request->get('brand');
        if ($msg = McpWrite::brandDenied($brand)) {
            return Response::error($msg);
        }
        $from = (string) $request->get('date_from');
        $to = (string) ($request->get('date_to') ?: Carbon::now('Asia/Jakarta')->toDateString());

        $q = DB::table('daily_tracker as dt')
            ->join('customers as c', 'c.id', '=', 'dt.customer_id')
            ->join('users as u', 'u.id', '=', 'dt.user_id')
            ->where('c.brand', $brand)
            ->whereBetween('dt.track_date', [$from, $to]);
        if ($cs = trim((string) $request->get('cs'))) {
            $csUser = DB::table('users')
                ->whereRaw('lower(COALESCE(display_name, username)) = ? OR lower(username) = ?', [mb_strtolower($cs), mb_strtolower($cs)])
                ->first(['id']);
            if (! $csUser) {
                return Response::error("Akun CS \"{$cs}\" tidak ditemukan. Cek list_accounts.");
            }
            $q->where('dt.user_id', $csUser->id);
        }
        $total = (clone $q)->count();
        if ($total > self::MAX_ENTRIES) {
            return Response::error("Ada {$total} entri manual di rentang ini, batasnya ".self::MAX_ENTRIES.'. Persempit date_from/date_to atau saring per cs.');
        }
        $entries = $q->orderBy('dt.created_at')->orderBy('dt.id')
            ->get(['dt.id', 'dt.user_id', 'dt.customer_id', 'dt.channel', 'dt.status', 'dt.note', 'dt.created_at', 'dt.track_date',
                'c.customer_name', 'c.customer_phone', DB::raw('COALESCE(u.display_name, u.username) AS cs_name')]);

        $linker = app(ManualEntryLinker::class);
        $users = [];
        $used = [];
        $plans = [];
        $changes = [];
        foreach ($entries as $e) {
            $user = $users[$e->user_id] ??= User::find($e->user_id);
            $target = $user ? $linker->findTarget($user, (int) $e->customer_id, (string) $e->track_date, $used) : null;
            if (! $target) {
                continue;
            }
            $used[] = "{$target->table}:{$target->order_id}:{$target->stage}";
            $plans[] = ['entry' => $e, 'target' => $target];
            $changes[] = [
                'entry_id' => (int) $e->id, 'cs' => $e->cs_name, 'tanggal' => (string) $e->track_date,
                'customer' => $e->customer_name, 'phone' => $e->customer_phone, 'status_kontak' => $e->status,
                'ke' => ManualEntryLinker::label($target), 'order_id' => $target->order_id, 'jatuh_tempo' => $target->due,
            ];
        }

        if ($apply && $plans) {
            $actor = McpWrite::user()?->id;
            DB::transaction(function () use ($plans, $linker, $actor) {
                foreach ($plans as $p) {
                    $e = $p['entry'];
                    $linker->mark($p['target'], (int) $e->user_id, (string) $e->channel, (string) $e->status, $e->note,
                        Carbon::parse($e->created_at), $actor);
                    DB::table('daily_tracker')->where('id', $e->id)->delete();
                }
            });
        }

        $warnings = [];
        if ($plans) {
            $warnings[] = 'Entri manual yang terhubung dihapus dari daily_tracker; isinya pindah ke tanda CP dan tetap tampil di Daily Report CS sebagai Onboarding/Follow Up.';
        }

        return McpWrite::result($apply, $changes, $warnings, [
            'brand' => $brand, 'rentang' => "{$from} s/d {$to}",
            'entri_manual_dicek' => $entries->count(), 'terhubung' => count($plans),
        ]);
    }

    public function schema(JsonSchema $schema): array
    {
        return [
            'brand' => $schema->string()->enum(McpWrite::BRANDS)->required(),
            'date_from' => $schema->string()->required()->description('YYYY-MM-DD (WIB): tanggal entri manual paling awal.'),
            'date_to' => $schema->string()->description('YYYY-MM-DD (WIB), default hari ini.'),
            'cs' => $schema->string()->description('Opsional: hanya entri akun CS ini (nama tampilan atau username).'),
            'apply' => $schema->boolean()->description('true = simpan. Default pratinjau.'),
        ];
    }
}
