<?php

namespace App\Mcp\Tools\Write;

use App\Lead\BroadcastListStore;
use App\Mcp\Support\McpWrite;
use App\Models\User;
use App\Soscom\OrderMapper;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;

#[Name('manage_broadcast_lists')]
#[Description('Kelola list broadcast (sama dengan halaman Cek Broadcast; dipakai filter segmen dan cek siapa yang sudah kena blast). action: list (lihat daftar), save (list baru; kunci brand+name+date yang sudah ada isinya diganti), update (ubah nama/CS/tanggal/channel), add_phones (tambah nomor, yang sudah ada dilewati), remove_phones (keluarkan nomor tertentu, mis. yang gagal kirim karena saldo habis; list tidak dihapus), delete (hapus seluruh list). Nomor boleh format 08/62/+62. Selain list: tanpa apply=true hanya pratinjau.')]
class ManageBroadcastListsTool extends WriteTool
{
    private const ACTIONS = ['list', 'save', 'update', 'add_phones', 'remove_phones', 'delete'];

    private const CHANNELS = ['everpro', 'kirimdev', 'lainnya'];

    private const MAX_PHONES = 100000;

    private const CHUNK = 1000;

    private BroadcastListStore $store;

    protected function toolName(): string
    {
        return 'manage_broadcast_lists';
    }

    protected function writeScope(): ?string
    {
        return McpWrite::SCOPE_TODO;
    }

    protected function run(Request $request, bool $apply): Response
    {
        $this->store = app(BroadcastListStore::class);
        $action = (string) $request->get('action');
        if (! in_array($action, self::ACTIONS, true)) {
            return Response::error('action wajib salah satu: '.implode(', ', self::ACTIONS).'.');
        }
        if ($action === 'list') {
            return $this->listLists($request);
        }
        if ($action === 'save') {
            return $this->save($request, $apply);
        }

        $list = $this->store->find((int) $request->get('list_id'));
        if (! $list) {
            return Response::error('List id '.(int) $request->get('list_id').' tidak ditemukan. Cek dengan action=list.');
        }
        if ($msg = McpWrite::brandDenied($list->brand)) {
            return Response::error($msg);
        }

        return match ($action) {
            'update' => $this->update($request, $apply, $list),
            'add_phones' => $this->addPhones($request, $apply, $list),
            'remove_phones' => $this->removePhones($request, $apply, $list),
            'delete' => $this->delete($apply, $list),
        };
    }

    private function listLists(Request $request): Response
    {
        $v = Validator::make($request->all(), [
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
        ]);
        if ($v->fails()) {
            return Response::error(implode(' ', $v->errors()->all()));
        }
        $brand = $request->get('brand');
        $user = McpWrite::user();
        $scope = $user instanceof User && $user->role !== 'owner' && $user->brand_scope ? $user->brand_scope : null;
        if ($scope && $brand && $brand !== $scope) {
            return Response::error("Akun ini hanya boleh melihat list brand {$scope}.");
        }
        $q = DB::table('broadcast_lists')
            ->select('id', 'brand', 'name', 'cs_name', 'broadcast_date', 'channel', 'source', 'phone_count')
            ->orderByDesc('broadcast_date')->orderByDesc('id')->limit(200);
        if ($brand = $scope ?? $brand) {
            $q->where('brand', $brand);
        }
        if ($from = $request->get('date_from')) {
            $q->where('broadcast_date', '>=', $from);
        }
        if ($to = $request->get('date_to')) {
            $q->where('broadcast_date', '<=', $to);
        }
        if ($name = $request->get('name')) {
            $q->whereRaw('LOWER(name) LIKE ?', ['%'.mb_strtolower((string) $name).'%']);
        }
        $rows = $q->get()->map(fn ($r) => [...(array) $r, 'id' => (int) $r->id, 'phone_count' => (int) $r->phone_count])->all();

        return Response::json(['count' => count($rows), 'lists' => $rows]);
    }

    private function save(Request $request, bool $apply): Response
    {
        $data = $request->all();
        if (is_string($data['name'] ?? null)) {
            $data['name'] = trim($data['name']); // "Promo " dan "Promo" = list yang sama
        }
        $v = Validator::make($data, [
            'brand' => ['required', Rule::in(McpWrite::BRANDS)],
            'name' => ['required', 'string', 'max:500'],
            'cs_name' => ['nullable', 'string', 'max:255'],
            'date' => ['required', 'date_format:Y-m-d'],
            'channel' => ['required', Rule::in(self::CHANNELS)],
            'filename' => ['nullable', 'string', 'max:255'],
            'members' => ['required', 'array', 'max:'.self::MAX_PHONES],
        ]);
        if ($v->fails()) {
            return Response::error(implode(' ', $v->errors()->all()));
        }
        if ($msg = McpWrite::brandDenied($data['brand'])) {
            return Response::error($msg);
        }

        $norm = $this->store->normalizeMembers((array) $data['members']);
        if ($norm['members'] === []) {
            return Response::error('Tidak ada nomor valid di members.');
        }
        $existing = $this->store->findByKey($data['brand'], $data['name'], $data['date']);
        $phones = array_column($norm['members'], 'phone');
        $summary = [
            'valid' => count($phones),
            'duplicates' => $norm['duplicates'],
            'invalid' => $norm['invalid'],
            'matched_customers' => $this->matchedCustomers($data['brand'], $phones),
            'replaced' => $existing !== null,
            'old_phone_count' => $existing ? (int) $existing->phone_count : null,
        ];
        $warnings = $existing ? ["List \"{$data['name']}\" tanggal {$data['date']} sudah ada (id {$existing->id}, {$existing->phone_count} nomor). Isinya akan diganti seluruhnya."] : [];
        if ($norm['invalid'] > 0) {
            $warnings[] = "{$norm['invalid']} nomor tidak valid dibuang.";
        }
        $change = ['action' => $existing ? 'ganti' : 'baru', 'brand' => $data['brand'], 'name' => $data['name'], 'date' => $data['date'], 'channel' => $data['channel'], 'phone_count' => count($phones)];

        $extra = ['summary' => $summary];
        if ($apply) {
            $res = $this->store->save([
                'brand' => $data['brand'], 'name' => $data['name'], 'cs_name' => $data['cs_name'] ?? null, 'date' => $data['date'],
                'channel' => $data['channel'], 'source' => 'mcp', 'filename' => $data['filename'] ?? null, 'members' => $norm['members'],
            ]);
            $extra['list_id'] = $res['id'];
        }

        return McpWrite::result($apply, [$change], $warnings, $extra);
    }

    private function update(Request $request, bool $apply, object $list): Response
    {
        $data = $request->all();
        $v = Validator::make($data, [
            'name' => ['nullable', 'string', 'max:500'],
            'cs_name' => ['nullable', 'string', 'max:255'],
            'date' => ['nullable', 'date_format:Y-m-d'],
            'channel' => ['nullable', Rule::in(self::CHANNELS)],
        ]);
        if ($v->fails()) {
            return Response::error(implode(' ', $v->errors()->all()));
        }
        if (array_key_exists('name', $data) && trim((string) $data['name']) === '') {
            return Response::error('name tidak boleh kosong.');
        }
        $fields = array_filter([
            'name' => isset($data['name']) ? trim((string) $data['name']) : null,
            'broadcast_date' => $data['date'] ?? null, 'channel' => $data['channel'] ?? null,
        ], fn ($x) => $x !== null);
        // cs_name: string kosong atau null = kosongkan.
        if (array_key_exists('cs_name', $data)) {
            $cs = trim((string) $data['cs_name']);
            $fields['cs_name'] = $cs === '' ? null : $cs;
        }
        if ($fields === []) {
            return Response::error('Isi minimal satu dari name, cs_name, date, channel.');
        }
        $name = $fields['name'] ?? $list->name;
        $date = $fields['broadcast_date'] ?? (string) $list->broadcast_date;
        $clash = "List \"{$name}\" tanggal {$date} di brand {$list->brand} sudah ada";
        $other = $this->store->findByKey($list->brand, $name, $date);
        if ($other && (int) $other->id !== (int) $list->id) {
            return Response::error("{$clash} (id {$other->id}). Ganti nama atau tanggal, atau hapus list itu dulu.");
        }

        $changes = [];
        foreach ($fields as $k => $new) {
            $changes[] = ['list_id' => (int) $list->id, 'field' => $k, 'old' => $list->{$k}, 'new' => $new];
        }
        if ($apply) {
            try {
                $this->store->updateInfo((int) $list->id, $fields);
            } catch (UniqueConstraintViolationException) {
                // List lain dengan kunci yang sama dibuat setelah cek di atas.
                return Response::error("{$clash}. Ganti nama atau tanggal, atau hapus list itu dulu.");
            }
        }

        return McpWrite::result($apply, $changes);
    }

    private function addPhones(Request $request, bool $apply, object $list): Response
    {
        $members = (array) ($request->get('members') ?? []);
        if ($members === [] || count($members) > self::MAX_PHONES) {
            return Response::error('members wajib diisi, maks '.self::MAX_PHONES.' nomor.');
        }
        $norm = $this->store->normalizeMembers($members);
        $current = $this->memberCount((int) $list->id);
        $inList = $this->phonesInList((int) $list->id, array_column($norm['members'], 'phone'));
        $new = array_values(array_filter($norm['members'], fn ($m) => ! isset($inList[$m['phone']])));
        if ($current + count($new) > self::MAX_PHONES) {
            return Response::error('List akan melebihi '.self::MAX_PHONES.' nomor.');
        }
        $summary = [
            'new' => count($new), 'already_in_list' => count($norm['members']) - count($new),
            'duplicates' => $norm['duplicates'], 'invalid' => $norm['invalid'],
            'matched_customers' => $this->matchedCustomers($list->brand, array_column($new, 'phone')),
            'phone_count_after' => $current + count($new),
        ];
        if ($apply) {
            $summary['added'] = $new ? $this->store->addMembers((int) $list->id, $new) : 0;
        }
        $change = ['action' => 'tambah nomor', 'list_id' => (int) $list->id, 'name' => $list->name, 'count' => count($new)];

        return McpWrite::result($apply, [$change], $norm['invalid'] ? ["{$norm['invalid']} nomor tidak valid dibuang."] : [], ['summary' => $summary]);
    }

    private function removePhones(Request $request, bool $apply, object $list): Response
    {
        $raw = array_values(array_map('strval', (array) ($request->get('phones') ?? [])));
        if ($raw === [] || count($raw) > self::MAX_PHONES) {
            return Response::error('phones wajib diisi, maks '.self::MAX_PHONES.' nomor.');
        }
        $byNorm = [];
        foreach ($raw as $p) {
            $byNorm[OrderMapper::normalizePhone($p)] ??= $p;
        }
        unset($byNorm['']);
        $inList = $this->phonesInList((int) $list->id, array_map('strval', array_keys($byNorm)));
        $found = array_map('strval', array_keys($inList));
        $notFound = array_values(array_diff_key($byNorm, $inList));
        $summary = [
            'found' => count($found),
            'not_found_count' => count($notFound),
            'not_found' => array_slice($notFound, 0, 50),
            'remaining' => $this->memberCount((int) $list->id) - count($found),
        ];
        if ($apply) {
            $summary['removed'] = $found ? $this->store->removePhones((int) $list->id, $found) : 0;
        }
        $change = ['action' => 'keluarkan nomor', 'list_id' => (int) $list->id, 'name' => $list->name, 'count' => count($found)];
        $warnings = $notFound ? [count($notFound).' nomor tidak ada di list ini, dilewati.'] : [];

        return McpWrite::result($apply, [$change], $warnings, ['summary' => $summary]);
    }

    private function delete(bool $apply, object $list): Response
    {
        if ($apply) {
            $this->store->delete((int) $list->id);
        }

        return McpWrite::result($apply, [[
            'action' => 'hapus list', 'list_id' => (int) $list->id, 'brand' => $list->brand, 'name' => $list->name,
            'date' => (string) $list->broadcast_date, 'phone_count' => (int) $list->phone_count,
        ]]);
    }

    /** Jumlah nomor sebenarnya; phone_count bisa tertinggal kalau list diubah di luar store. */
    private function memberCount(int $id): int
    {
        return DB::table('broadcast_list_members')->where('list_id', $id)->count();
    }

    /** @return array<string, true> nomor (sudah normal) yang ada di list */
    private function phonesInList(int $id, array $phones): array
    {
        $out = [];
        foreach (array_chunk($phones, self::CHUNK) as $chunk) {
            foreach (DB::table('broadcast_list_members')->where('list_id', $id)->whereIn('phone', $chunk)->pluck('phone') as $p) {
                $out[(string) $p] = true;
            }
        }

        return $out;
    }

    private function matchedCustomers(string $brand, array $phones): int
    {
        $n = 0;
        foreach (array_chunk($phones, self::CHUNK) as $chunk) {
            $n += DB::table('customers')->where('brand', $brand)->whereIn('customer_phone', $chunk)->distinct()->count('customer_phone');
        }

        return $n;
    }

    public function schema(JsonSchema $schema): array
    {
        $member = $schema->object([
            'phone' => $schema->string()->required()->description('Nomor HP, format 08/62/+62 bebas.'),
            'name' => $schema->string()->description('Nama penerima (opsional).'),
        ]);

        return [
            'action' => $schema->string()->enum(self::ACTIONS)->required(),
            'list_id' => $schema->integer()->description('update/add_phones/remove_phones/delete: id dari action=list.'),
            'brand' => $schema->string()->enum(McpWrite::BRANDS)->description('save: wajib. list: saringan.'),
            'name' => $schema->string()->description('save: nama broadcast (wajib). update: nama baru. list: cari nama (mengandung).'),
            'cs_name' => $schema->string()->description('save/update: nama CS pengirim. update: string kosong = kosongkan.'),
            'date' => $schema->string()->description('save (wajib)/update: tanggal broadcast YYYY-MM-DD.'),
            'channel' => $schema->string()->enum(self::CHANNELS)->description('save (wajib)/update.'),
            'filename' => $schema->string()->description('save: nama file asal (opsional).'),
            'members' => $schema->array()->items($member)->max(self::MAX_PHONES)->description('save/add_phones: daftar nomor ({phone, name} atau teks nomor saja).'),
            'phones' => $schema->array()->items($schema->string())->max(self::MAX_PHONES)->description('remove_phones: nomor yang dikeluarkan.'),
            'date_from' => $schema->string()->description('list: tanggal broadcast mulai YYYY-MM-DD.'),
            'date_to' => $schema->string()->description('list: tanggal broadcast sampai YYYY-MM-DD.'),
            'apply' => $schema->boolean()->description('false/kosong = pratinjau. true = simpan, hanya setelah pengguna setuju.'),
        ];
    }
}
