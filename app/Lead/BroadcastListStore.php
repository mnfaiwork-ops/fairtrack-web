<?php

namespace App\Lead;

use App\Soscom\OrderMapper;
use Illuminate\Support\Facades\DB;

/**
 * Tulis list broadcast (tabel yang sama dengan halaman Cek Broadcast). Dipakai endpoint web
 * LeadWriteController dan tool MCP manage_broadcast_lists. phone_count selalu dihitung ulang
 * dari broadcast_list_members di transaksi yang sama.
 */
class BroadcastListStore
{
    private const CHUNK = 500;

    private const INFO_FIELDS = ['name', 'cs_name', 'broadcast_date', 'channel'];

    /**
     * Normalkan nomor seperti Cek Broadcast. Tidak valid = kosong, bukan teks/angka, atau < 10 digit. Duplikat dibuang,
     * nama pertama dipakai. Anggota boleh berupa teks nomor saja.
     *
     * @param  array<int, string|array{phone?: mixed, name?: ?string}>  $members
     * @return array{members: list<array{phone: string, name: ?string}>, invalid: int, duplicates: int}
     */
    public function normalizeMembers(array $members): array
    {
        $out = [];
        $invalid = 0;
        $duplicates = 0;
        foreach ($members as $m) {
            $raw = is_array($m) ? ($m['phone'] ?? '') : $m;
            $phone = is_scalar($raw) ? OrderMapper::normalizePhone((string) $raw) : '';
            if (strlen($phone) < 10) {
                $invalid++;

                continue;
            }
            if (isset($out[$phone])) {
                $duplicates++;

                continue;
            }
            $name = is_array($m) && is_scalar($m['name'] ?? null) && trim((string) $m['name']) !== '' ? (string) $m['name'] : null;
            $out[$phone] = ['phone' => (string) $phone, 'name' => $name];
        }

        return ['members' => array_values($out), 'invalid' => $invalid, 'duplicates' => $duplicates];
    }

    /**
     * Upsert per (brand, name, broadcast_date): isi list lama diganti.
     *
     * @param  array{brand: string, name: string, cs_name?: ?string, date: string, channel?: ?string, source?: ?string, filename?: ?string, members: array}  $data
     * @return array{id: int, replaced: bool}
     */
    public function save(array $data): array
    {
        return DB::transaction(function () use ($data) {
            $key = ['brand' => $data['brand'], 'name' => $data['name'], 'broadcast_date' => $data['date']];
            $fields = [
                'cs_name' => $data['cs_name'] ?? null, 'channel' => $data['channel'] ?? null, 'source' => $data['source'] ?? null,
                'filename' => $data['filename'] ?? null, 'created_at' => now(),
            ];
            $id = DB::table('broadcast_lists')->where($key)->value('id');
            $replaced = $id !== null;
            if ($replaced) {
                DB::table('broadcast_list_members')->where('list_id', $id)->delete();
                DB::table('broadcast_lists')->where('id', $id)->update($fields);
            } else {
                $id = DB::table('broadcast_lists')->insertGetId([...$key, ...$fields]);
            }
            $this->insertMembers((int) $id, $data['members']);
            $this->recount((int) $id);

            return ['id' => (int) $id, 'replaced' => $replaced];
        });
    }

    public function find(int $id): ?object
    {
        return DB::table('broadcast_lists')->where('id', $id)->first();
    }

    public function findByKey(string $brand, string $name, string $date): ?object
    {
        return DB::table('broadcast_lists')->where(['brand' => $brand, 'name' => $name, 'broadcast_date' => $date])->first();
    }

    /** @param  array<string, mixed>  $fields  hanya name, cs_name, broadcast_date, channel */
    public function updateInfo(int $id, array $fields): void
    {
        $fields = array_intersect_key($fields, array_flip(self::INFO_FIELDS));
        if ($fields !== []) {
            // Transaksi sendiri (savepoint kalau bersarang): bentrok kunci unik tidak membatalkan transaksi pemanggil.
            DB::transaction(fn () => DB::table('broadcast_lists')->where('id', $id)->update($fields));
        }
    }

    /** @return int jumlah nomor yang benar-benar baru */
    public function addMembers(int $id, array $members): int
    {
        return DB::transaction(function () use ($id, $members) {
            $before = DB::table('broadcast_list_members')->where('list_id', $id)->count();
            $this->insertMembers($id, $members);

            return $this->recount($id) - $before;
        });
    }

    /** @param  list<string>  $phones  sudah dinormalkan */
    public function removePhones(int $id, array $phones): int
    {
        return DB::transaction(function () use ($id, $phones) {
            $deleted = 0;
            foreach (array_chunk(array_values(array_unique($phones)), self::CHUNK) as $chunk) {
                $deleted += DB::table('broadcast_list_members')->where('list_id', $id)->whereIn('phone', $chunk)->delete();
            }
            $this->recount($id);

            return $deleted;
        });
    }

    public function delete(int $id): void
    {
        DB::transaction(function () use ($id) {
            DB::table('broadcast_list_members')->where('list_id', $id)->delete();
            DB::table('broadcast_lists')->where('id', $id)->delete();
        });
    }

    private function insertMembers(int $id, array $members): void
    {
        foreach (array_chunk($members, self::CHUNK) as $chunk) {
            DB::table('broadcast_list_members')->insertOrIgnore(array_map(
                fn ($m) => ['list_id' => $id, 'phone' => (string) $m['phone'], 'name' => $m['name'] ?? null], $chunk
            ));
        }
    }

    private function recount(int $id): int
    {
        $n = DB::table('broadcast_list_members')->where('list_id', $id)->count();
        DB::table('broadcast_lists')->where('id', $id)->update(['phone_count' => $n]);

        return $n;
    }
}
