<?php

namespace App\Kirimdev;

use App\Soscom\OrderMapper;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Sinkron Kirimdev di server, padanan kirimdevSync.ts FT Lead untuk nomor (accounts), broadcast, penerimanya,
 * dan template per nomor (Lead 1.23.0). Pesan dan percakapan chat belum dipindah (lihat kartu T08), jadi
 * match_key template tidak dihitung di sini.
 */
class KirimdevSync
{
    public const BRANDS = ['amura', 'reglow'];

    /** Status penerima masih bergerak (sent, delivered, read) beberapa hari setelah broadcast selesai. */
    private const STATUS_REFRESH_DAYS = 7;

    private const CHUNK = 500;

    public static function statusKey(string $brand): string
    {
        return "kirimdev_sync_last:{$brand}";
    }

    /**
     * @param  ?string  $since  'YYYY-MM-DD': broadcast yang dibuat sebelum tanggal ini tidak disentuh
     * @return array{brand:string, skipped:bool, accounts:int, broadcasts:int, recipients:int, error:?string}
     */
    public function syncBrand(string $brand, ?string $since = null): array
    {
        $result = ['brand' => $brand, 'skipped' => false, 'accounts' => 0, 'broadcasts' => 0, 'recipients' => 0, 'error' => null];
        $key = (string) config("services.kirimdev.{$brand}");
        if ($key === '') {
            return [...$result, 'skipped' => true];
        }
        $client = new KirimdevClient($key);
        try {
            $result['accounts'] = $this->syncAccounts($brand, $client);
            [$result['broadcasts'], $result['recipients']] = $this->syncBroadcasts($brand, $client, $since);
            // Template sesudah broadcast: gagal di satu nomor tidak membatalkan sinkron broadcast.
            $this->syncTemplates($brand, $client);
        } catch (Throwable $e) {
            // Pesan dari API atau "Kirimdev HTTP nnn"; key tidak pernah ada di dalamnya.
            $result['error'] = mb_substr($e->getMessage(), 0, 300);
        }
        DB::table('app_config')->upsert([[
            'key' => self::statusKey($brand),
            'value' => json_encode([
                'finished_at' => now()->toIso8601String(), 'accounts' => $result['accounts'],
                'broadcasts' => $result['broadcasts'], 'recipients' => $result['recipients'], 'error' => $result['error'],
            ]),
        ]], ['key'], ['value']);

        return $result;
    }

    /** "Cs Amura Tia" jadi "Tia" (csNameFromAccount). */
    public static function csNameFromAccount(?string $name): string
    {
        $words = array_filter(preg_split('/\s+/', (string) $name) ?: [], fn ($w) => $w !== '' && ! preg_match('/^(cs|amura|reglow|beauty|consultan|consultant)$/i', $w));

        return $words ? implode(' ', $words) : (string) $name;
    }

    /**
     * Tombol Refresh di tab Template: hanya template nomor-nomor brand ini, jauh lebih cepat dari sinkron penuh.
     *
     * @return array{templates:int, errors:list<string>}
     */
    public function refreshTemplates(string $brand): array
    {
        $key = (string) config("services.kirimdev.{$brand}");
        if ($key === '') {
            return ['templates' => 0, 'errors' => ['Belum ada API key Kirimdev untuk brand ini.']];
        }

        return $this->syncTemplates($brand, new KirimdevClient($key));
    }

    /** @return array{templates:int, errors:list<string>} */
    private function syncTemplates(string $brand, KirimdevClient $client): array
    {
        $count = 0;
        $errors = [];
        $accounts = DB::table('kirimdev_accounts')->where('brand', $brand)->get(['phone_number_id', 'cs_name']);
        foreach ($accounts as $a) {
            try {
                foreach ($client->templates($a->phone_number_id) as $page) {
                    $count += $this->upsertTemplates($brand, $a->phone_number_id, $page);
                }
            } catch (Throwable $e) {
                $errors[] = ($a->cs_name ?: $a->phone_number_id).': '.mb_substr($e->getMessage(), 0, 200);
            }
        }

        return ['templates' => $count, 'errors' => $errors];
    }

    /** variables dan submitted_from_ft milik FT (isi form); sinkron tidak menimpanya. */
    private function upsertTemplates(string $brand, string $phoneNumberId, array $page): int
    {
        $syncedAt = now()->toIso8601String();
        $n = 0;
        foreach ($page as $t) {
            if (empty($t['name'])) {
                continue;
            }
            DB::statement(
                'INSERT INTO kirimdev_templates (phone_number_id, name, language, brand, status, category, content, created_at, id, components, updated_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?)
                 ON CONFLICT (phone_number_id, name, language) DO UPDATE SET
                   brand=excluded.brand, status=excluded.status, category=excluded.category, content=excluded.content,
                   created_at=excluded.created_at, id=COALESCE(excluded.id, kirimdev_templates.id),
                   components=COALESCE(excluded.components, kirimdev_templates.components), updated_at=excluded.updated_at',
                [
                    $phoneNumberId, $t['name'], $t['language'] ?? 'id', $brand, $t['status'] ?? null, $t['category'] ?? null,
                    $t['content'] ?? null, $t['created_at'] ?? null, $t['id'] ?? null,
                    is_array($t['components'] ?? null) ? json_encode($t['components']) : null, $t['updated_at'] ?? $syncedAt,
                ],
            );
            $n++;
        }

        return $n;
    }

    private function syncAccounts(string $brand, KirimdevClient $client): int
    {
        $rows = [];
        foreach ($client->accounts() as $a) {
            if (empty($a['phone_number_id'])) {
                continue;
            }
            $rows[] = [
                'phone_number_id' => $a['phone_number_id'], 'brand' => $brand, 'phone_number' => $a['phone_number'] ?? null,
                'account_name' => $a['name'] ?? null, 'cs_name' => self::csNameFromAccount($a['name'] ?? null),
                'status' => $a['status'] ?? null, 'synced_at' => now(),
            ];
        }
        // cs_name hanya diisi saat baris pertama kali dibuat, supaya koreksi manual tidak tertimpa.
        DB::table('kirimdev_accounts')->upsert($rows, ['phone_number_id'], ['brand', 'phone_number', 'account_name', 'status', 'synced_at']);

        return count($rows);
    }

    /** @return array{0:int, 1:int} jumlah broadcast dan baris penerima yang ditarik */
    private function syncBroadcasts(string $brand, KirimdevClient $client, ?string $since): array
    {
        $all = [];
        foreach ($client->broadcasts() as $page) {
            $fresh = array_filter($page, fn ($b) => $since === null || substr((string) ($b['created_at'] ?? ''), 0, 10) >= $since);
            array_push($all, ...$fresh);
            // Daftar terbaru dulu: halaman yang seluruhnya lebih tua dari batas berarti sisanya juga.
            if ($since !== null && $page && ! $fresh) {
                break;
            }
        }
        $stored = DB::table('kirimdev_broadcasts')->where('brand', $brand)->get(['id', 'updated_at', 'recipients_synced_at'])->keyBy('id');
        $syncedAt = now()->utc()->format('Y-m-d\TH:i:s.v\Z');

        foreach (array_chunk($all, self::CHUNK) as $chunk) {
            DB::statement(
                'INSERT INTO kirimdev_broadcasts (id, brand, name, status, phone_number_id, phone_number, template_name, template_language,
                    failure_reason, total_count, sent_count, failed_count, scheduled_at, created_at, updated_at, synced_at)
                 VALUES '.implode(',', array_fill(0, count($chunk), '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')).'
                 ON CONFLICT (id) DO UPDATE SET name = excluded.name, status = excluded.status,
                    phone_number_id = COALESCE(excluded.phone_number_id, kirimdev_broadcasts.phone_number_id),
                    phone_number = COALESCE(excluded.phone_number, kirimdev_broadcasts.phone_number),
                    template_name = COALESCE(excluded.template_name, kirimdev_broadcasts.template_name),
                    template_language = COALESCE(excluded.template_language, kirimdev_broadcasts.template_language),
                    failure_reason = excluded.failure_reason, total_count = excluded.total_count, sent_count = excluded.sent_count,
                    failed_count = excluded.failed_count, scheduled_at = excluded.scheduled_at, updated_at = excluded.updated_at,
                    synced_at = excluded.synced_at',
                array_merge(...array_map(fn ($b) => [
                    $b['id'], $brand, $b['name'] ?? null, $b['status'] ?? null, $b['whatsapp_account']['phone_number_id'] ?? null,
                    self::phone($b['whatsapp_account']['phone_number'] ?? null), $b['template']['name'] ?? null, $b['template']['language'] ?? null,
                    $b['failure_reason'] ?? null, $b['total_count'] ?? null, $b['sent_count'] ?? null, $b['failed_count'] ?? null,
                    $b['scheduled_at'] ?? null, $b['created_at'] ?? null, $b['updated_at'] ?? null, $syncedAt,
                ], $chunk))
            );
        }

        $recipients = 0;
        foreach ($all as $b) {
            if (! $this->recipientsStale($b, $stored->get($b['id']))) {
                continue;
            }
            foreach ($client->broadcastRecipients($b['id']) as $page) {
                $recipients += $this->upsertRecipients($brand, $b['id'], $page, $syncedAt);
            }
            DB::table('kirimdev_broadcasts')->where('id', $b['id'])->update(['recipients_synced_at' => $syncedAt]);
        }

        return [count($all), $recipients];
    }

    private function recipientsStale(array $b, ?object $stored): bool
    {
        $status = $b['status'] ?? null;
        if ($status === 'draft') {
            return false;
        }
        if (! $stored?->recipients_synced_at || $stored->updated_at !== ($b['updated_at'] ?? null)) {
            return true;
        }
        if (in_array($status, ['running', 'scheduled'], true)) {
            return true;
        }

        return Carbon::parse($b['created_at'] ?? 'now')->greaterThan(now()->subDays(self::STATUS_REFRESH_DAYS));
    }

    /** @param  list<array<string, mixed>>  $page */
    private function upsertRecipients(string $brand, string $broadcastId, array $page, string $syncedAt): int
    {
        if (! $page) {
            return 0;
        }
        $phones = array_values(array_unique(array_filter(array_map(fn ($r) => self::phone($r['phone_number'] ?? null), $page))));
        $customers = $this->customersByPhone($brand, $phones);
        $rows = array_map(function ($r) use ($broadcastId, $customers, $syncedAt) {
            $phone = self::phone($r['phone_number'] ?? null);

            return [
                $broadcastId.':'.$r['contact_id'], $broadcastId, $r['contact_id'], $r['contact_name'] ?? null, $phone, $r['bsuid'] ?? null,
                $r['status'] ?? null, $r['wamid'] ?? null, $r['error']['code'] ?? null, $r['error']['message'] ?? null, $r['error']['provider_code'] ?? null,
                $r['sent_at'] ?? null, $r['delivered_at'] ?? null, $r['read_at'] ?? null, $r['failed_at'] ?? null, $r['created_at'] ?? null,
                $phone !== null ? ($customers[$phone] ?? null) : null, $syncedAt,
            ];
        }, $page);
        DB::statement(
            'INSERT INTO kirimdev_broadcast_recipients (id, broadcast_id, contact_id, contact_name, phone_number, bsuid, status, wamid,
                error_code, error_message, provider_code, sent_at, delivered_at, read_at, failed_at, created_at, customer_id, synced_at)
             VALUES '.implode(',', array_fill(0, count($rows), '(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')).'
             ON CONFLICT (id) DO UPDATE SET contact_name = excluded.contact_name, phone_number = excluded.phone_number, status = excluded.status,
                wamid = excluded.wamid, error_code = excluded.error_code, error_message = excluded.error_message,
                provider_code = excluded.provider_code, sent_at = excluded.sent_at, delivered_at = excluded.delivered_at,
                read_at = excluded.read_at, failed_at = excluded.failed_at,
                customer_id = COALESCE(excluded.customer_id, kirimdev_broadcast_recipients.customer_id), synced_at = excluded.synced_at',
            array_merge(...$rows)
        );

        return count($rows);
    }

    /**
     * Customer per nomor 62..., brand yang sama didahulukan. Desktop memuat semua customer ke memori;
     * di server dicari per halaman supaya tidak menarik ratusan ribu baris tiap 15 menit.
     *
     * @param  list<string>  $phones
     * @return array<string, int>
     */
    private function customersByPhone(string $brand, array $phones): array
    {
        if (! $phones) {
            return [];
        }
        $variants = array_merge(...array_map(fn ($k) => [$k, '0'.substr($k, 2), '+'.$k, substr($k, 2)], $phones));
        $map = [];
        $found = DB::table('customers')->whereIn('customer_phone', $variants)
            ->orderByRaw('CASE WHEN brand = ? THEN 1 ELSE 0 END', [$brand])->orderBy('id')->get(['id', 'customer_phone']);
        foreach ($found as $c) {
            $map[OrderMapper::normalizePhone($c->customer_phone)] = $c->id;
        }

        return $map;
    }

    private static function phone(?string $raw): ?string
    {
        $phone = OrderMapper::normalizePhone((string) $raw);

        return $phone === '' ? null : $phone;
    }
}
