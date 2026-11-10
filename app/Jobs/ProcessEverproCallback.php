<?php

namespace App\Jobs;

use App\Everpro\EverproCrypto;
use App\Soscom\OrderMapper;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Membuka satu callback Everpro dan, untuk broadcast_delivery_status, menulis statusnya ke everpro_blasts.
 * Job hanya membawa callback_id. Error dicatat sebagai jenisnya saja: pesan exception bisa memuat nomor.
 */
class ProcessEverproCallback implements ShouldQueue
{
    use Queueable;

    /** Status yang hanya boleh naik. Urutan event dari Everpro tidak dijamin. */
    private const RANK = ['requesting' => 0, 'processing' => 1, 'success' => 2, 'delivered' => 3, 'read' => 4];

    public function __construct(public string $callbackId) {}

    public function handle(): void
    {
        $callback = DB::table('everpro_callbacks')->where('callback_id', $this->callbackId)->first();
        if (! $callback || $callback->processed_at !== null) {
            return;
        }
        $error = null;
        try {
            if ($callback->event === 'broadcast_delivery_status') {
                $this->broadcastStatus($callback);
            }
        } catch (RuntimeException $e) {
            $error = $e->getMessage(); // kode pendek dari kelas ini dan EverproCrypto
        } catch (Throwable $e) {
            $error = class_basename($e);
        }
        if ($error !== null) {
            Log::warning('everpro.callback.failed', [
                'callback_id' => $callback->callback_id, 'brand' => $callback->brand, 'event' => $callback->event, 'error' => $error,
            ]);
        }
        DB::table('everpro_callbacks')->where('id', $callback->id)->update($error === null
            ? ['processed_at' => now(), 'error' => null]
            : ['error' => $error]);
    }

    private function broadcastStatus(object $callback): void
    {
        $key = (string) config("services.everpro.{$callback->brand}.encryption_key");
        if ($key === '') {
            throw new RuntimeException('no_encryption_key');
        }
        if (! $callback->encrypted_payload) {
            throw new RuntimeException('no_encrypted_data');
        }
        $data = EverproCrypto::decrypt($callback->encrypted_payload, $key);

        $messageId = trim((string) ($data['message_status_id'] ?? ''));
        $status = strtolower(trim((string) ($data['status'] ?? '')));
        if ($messageId === '' || $status === '') {
            throw new RuntimeException('missing_field');
        }
        $to = OrderMapper::normalizePhone((string) ($data['customer_phone_number'] ?? ''));
        $from = OrderMapper::normalizePhone((string) ($data['device_phone_number'] ?? ''));
        $name = trim((string) ($data['broadcast_name'] ?? ''));
        $createdWib = self::wib($data['message_created_at'] ?? null)?->format('d-m-Y H:i:s');
        $statusAt = self::wib($data['message_status_updated_at'] ?? null);
        $brand = $callback->brand;

        DB::transaction(function () use ($brand, $messageId, $status, $statusAt, $to, $from, $name, $createdWib) {
            $row = DB::table('everpro_blasts')->where('brand', $brand)->where('message_status_id', $messageId)->lockForUpdate()->first();
            if (! $row) {
                $row = $this->adoptOrCreate($brand, $messageId, $to, $from, $name === '' ? null : $name, $createdWib);
            }
            $update = [];
            if (self::wins($status, $statusAt, $row->blast_status, $row->message_status_at)) {
                $update = ['blast_status' => $status, 'message_status_at' => $statusAt];
            }
            // Event yang datang lebih dulu bisa belum membawa nama broadcast.
            if ($row->broadcast_name === null && $name !== '') {
                $update['broadcast_name'] = $name;
            }
            if ($update) {
                DB::table('everpro_blasts')->where('id', $row->id)->update($update);
            }
        });
    }

    /** Baris import CSV untuk pesan yang sama diberi kunci callback; kalau tidak ada, buat baris baru. */
    private function adoptOrCreate(string $brand, string $messageId, string $to, string $from, ?string $name, ?string $createdWib): object
    {
        $variants = $to === '' ? [] : [$to, '0'.substr($to, 2), '+'.$to, substr($to, 2)];
        if ($variants && $name !== null && $createdWib !== null) {
            $csv = DB::table('everpro_blasts')->whereNull('message_status_id')->whereIn('to_number', $variants)
                ->where('broadcast_name', $name)->where('created_at_wib', $createdWib)->lockForUpdate()->first();
            if ($csv) {
                DB::table('everpro_blasts')->where('id', $csv->id)->update(['brand' => $brand, 'message_status_id' => $messageId]);
                $csv->message_status_at = null;

                return $csv;
            }
        }
        $customer = $variants
            ? DB::table('customers')->where('brand', $brand)->whereIn('customer_phone', $variants)->orderByDesc('id')->value('id')
            : null;
        // Callback kembar yang berjalan bersamaan: yang kalah memakai baris pemenang.
        DB::table('everpro_blasts')->insertOrIgnore([
            'brand' => $brand, 'message_status_id' => $messageId, 'broadcast_name' => $name, 'from_number' => $from ?: null,
            'to_number' => $to ?: null, 'created_at_wib' => $createdWib, 'customer_id' => $customer,
        ]);
        $row = DB::table('everpro_blasts')->where('brand', $brand)->where('message_status_id', $messageId)->lockForUpdate()->first();
        if (! $row) {
            throw new RuntimeException('duplicate_blast_row');
        }

        return $row;
    }

    /**
     * Status hanya naik: requesting < processing < success < delivered < read. failed, canceled, dan status
     * lain tidak menimpa delivered/read; terhadap sisanya yang menang adalah event bertanggal lebih baru.
     */
    public static function wins(string $new, ?Carbon $newAt, ?string $current, ?string $currentAt): bool
    {
        if ($current === null || $current === '') {
            return true;
        }
        $newRank = self::RANK[$new] ?? null;
        $currentRank = self::RANK[$current] ?? null;
        if ($newRank !== null && $currentRank !== null) {
            return $newRank > $currentRank;
        }
        if ($currentRank !== null && $currentRank >= self::RANK['delivered']) {
            return false;
        }
        if ($newRank !== null && $newRank >= self::RANK['delivered']) {
            return true;
        }
        if ($newAt === null || $currentAt === null) {
            return $currentAt === null;
        }

        return $newAt->greaterThan(Carbon::parse($currentAt));
    }

    private static function wib(mixed $iso): ?Carbon
    {
        if (! is_string($iso) || trim($iso) === '') {
            return null;
        }
        try {
            return Carbon::parse($iso)->setTimezone('Asia/Jakarta');
        } catch (Throwable) {
            return null;
        }
    }
}
