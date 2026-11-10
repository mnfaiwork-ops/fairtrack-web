<?php

namespace Tests\Feature;

use App\Everpro\EverproCrypto;
use App\Jobs\ProcessEverproCallback;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class EverproCallbackTest extends TestCase
{
    use RefreshDatabase;

    private const CALLBACK_KEY = 'kunci-callback-palsu';

    private const ENCRYPTION_KEY = 'kunci-enkripsi-palsu';

    private const PHONE = '6281234500077';

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.everpro.amura.callback_key' => self::CALLBACK_KEY,
            'services.everpro.amura.encryption_key' => self::ENCRYPTION_KEY,
            'services.everpro.reglow.callback_key' => null,
            'services.everpro.reglow.encryption_key' => null,
        ]);
    }

    /** @return array<string, mixed> isi encrypted_data event broadcast_delivery_status */
    private function payload(string $status, array $fields = []): array
    {
        return [
            'message_status_id' => 'msg-1', 'broadcast_name' => 'Promo 11.11', 'customer_phone_number' => self::PHONE,
            'customer_bsuid' => 'ID.1', 'device_phone_number' => '62811989719', 'customer_conversation_id' => 'conv-1',
            'status' => $status, 'message_created_at' => '2026-11-10T01:05:27.000Z', 'message_status_updated_at' => '2026-11-10T01:06:00.000Z',
            ...$fields,
        ];
    }

    private function send(array $data, array $options = []): TestResponse
    {
        $body = json_encode([
            'id' => $options['id'] ?? (string) Str::uuid(), 'user_id' => 'u-1', 'timestamp' => '2026-11-10T01:06:01.000Z',
            'event' => $options['event'] ?? 'broadcast_delivery_status',
            'encrypted_data' => EverproCrypto::encrypt($data, $options['encryption_key'] ?? self::ENCRYPTION_KEY),
        ]);
        $signature = $options['signature'] ?? EverproCrypto::sign($body, self::CALLBACK_KEY);

        return $this->call('POST', '/api/everpro/callback/'.($options['brand'] ?? 'amura'), [], [], [], [
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json',
            'HTTP_USER_AGENT' => 'everpro', 'HTTP_X_EVERPRO_SIGNATURE' => $signature,
        ], $body);
    }

    public function test_signature_benar_disimpan_dan_dipetakan_ke_everpro_blasts(): void
    {
        $customer = DB::table('customers')->insertGetId(['customer_name' => 'Ani', 'customer_phone' => '081234500077', 'brand' => 'amura']);
        DB::table('customers')->insert(['customer_name' => 'Ani Reglow', 'customer_phone' => self::PHONE, 'brand' => 'reglow']);

        $this->send($this->payload('success'), ['id' => 'cb-1'])->assertOk()->assertExactJson(['ok' => true]);

        $callback = DB::table('everpro_callbacks')->sole();
        $this->assertSame(['cb-1', 'amura', 'broadcast_delivery_status'], [$callback->callback_id, $callback->brand, $callback->event]);
        $this->assertNotNull($callback->processed_at);
        $this->assertNull($callback->error);
        $this->assertStringNotContainsString(self::PHONE, $callback->encrypted_payload);

        $blast = DB::table('everpro_blasts')->sole();
        $this->assertSame(
            ['amura', 'msg-1', 'Promo 11.11', '62811989719', self::PHONE, 'success', '10-11-2026 08:05:27', $customer, null],
            [$blast->brand, $blast->message_status_id, $blast->broadcast_name, $blast->from_number, $blast->to_number, $blast->blast_status, $blast->created_at_wib, $blast->customer_id, $blast->import_batch_id]
        );
    }

    public function test_signature_salah_atau_key_kosong_ditolak(): void
    {
        $this->send($this->payload('success'), ['signature' => str_repeat('0', 64)])->assertUnauthorized();
        $this->send($this->payload('success'), ['signature' => ''])->assertUnauthorized();
        // Reglow belum punya key: signature apa pun ditolak, termasuk HMAC dengan key kosong.
        $this->send($this->payload('success'), ['brand' => 'reglow'])->assertUnauthorized();
        $body = '{"id":"x","event":"broadcast_delivery_status"}';
        $this->call('POST', '/api/everpro/callback/reglow', [], [], [], ['HTTP_X_EVERPRO_SIGNATURE' => hash_hmac('sha256', $body, '')], $body)->assertUnauthorized();

        $this->assertSame(0, DB::table('everpro_callbacks')->count());
        $this->assertSame(0, DB::table('everpro_blasts')->count());
    }

    public function test_brand_tidak_dikenal_404_dan_tanpa_sesi(): void
    {
        $this->send($this->payload('success'), ['brand' => 'lain'])->assertNotFound();
        $this->getJson('/api/everpro/callback/amura')->assertStatus(405);
        $this->send($this->payload('success'))->assertOk()->assertHeaderMissing('Set-Cookie');
    }

    public function test_callback_id_sama_dua_kali_satu_baris(): void
    {
        $this->send($this->payload('delivered'), ['id' => 'cb-1'])->assertOk();
        $this->send($this->payload('read'), ['id' => 'cb-1'])->assertOk();

        $this->assertSame(1, DB::table('everpro_callbacks')->count());
        $this->assertSame('delivered', DB::table('everpro_blasts')->sole()->blast_status);
    }

    public function test_dekripsi_payload_dan_payload_rusak(): void
    {
        $data = $this->payload('read');
        $this->assertSame($data, EverproCrypto::decrypt(EverproCrypto::encrypt($data, self::ENCRYPTION_KEY), self::ENCRYPTION_KEY));

        // Bentuk dari contoh Go di docs: base64(nonce 12 byte + ciphertext + tag 16 byte), kunci SHA-256 dari teks key.
        $nonce = str_repeat("\x01", 12);
        $cipher = openssl_encrypt('{"a":1}', 'aes-256-gcm', hash('sha256', 'k', true), OPENSSL_RAW_DATA, $nonce, $tag);
        $this->assertSame(['a' => 1], EverproCrypto::decrypt(base64_encode($nonce.$cipher.$tag), 'k'));

        $this->send($data, ['id' => 'cb-salah-key', 'encryption_key' => 'key-lain'])->assertOk();
        $failed = DB::table('everpro_callbacks')->where('callback_id', 'cb-salah-key')->sole();
        $this->assertSame('decrypt_failed', $failed->error);
        $this->assertNull($failed->processed_at);
        $this->assertSame(0, DB::table('everpro_blasts')->count());
    }

    public function test_status_tidak_turun(): void
    {
        $at = fn (int $minute) => ['message_status_updated_at' => sprintf('2026-11-10T01:%02d:00.000Z', $minute)];
        $current = fn () => DB::table('everpro_blasts')->sole()->blast_status;

        $this->send($this->payload('read', $at(9)));
        $this->send($this->payload('delivered', $at(8)));
        $this->assertSame('read', $current());
        $this->send($this->payload('failed', $at(10)));
        $this->send($this->payload('success', $at(7)));
        $this->assertSame('read', $current());

        // Pesan kedua: failed menimpa success, canceled yang lebih lama tidak menimpa failed, delivered tetap menang.
        $second = fn (string $status, int $minute) => $this->send($this->payload($status, ['message_status_id' => 'msg-2', 'customer_phone_number' => '6281200000002', ...$at($minute)]));
        $status2 = fn () => DB::table('everpro_blasts')->where('message_status_id', 'msg-2')->sole()->blast_status;
        $second('processing', 1);
        $second('requesting', 2);
        $this->assertSame('processing', $status2());
        $second('success', 3);
        $second('failed', 5);
        $this->assertSame('failed', $status2());
        $second('canceled', 4);
        $second('success', 4);
        $this->assertSame('failed', $status2());
        $second('delivered', 4);
        $this->assertSame('delivered', $status2());
        $this->assertSame(2, DB::table('everpro_blasts')->count());
    }

    public function test_aturan_status_per_pasangan(): void
    {
        $t = fn (int $minute) => Carbon::parse("2026-11-10 08:{$minute}:00", 'Asia/Jakarta');
        $wins = fn (string $new, int $newAt, ?string $current, int $currentAt) => ProcessEverproCallback::wins($new, $t($newAt), $current, $current === null ? null : $t($currentAt)->toIso8601String());

        $this->assertTrue($wins('requesting', 10, null, 0));
        $this->assertTrue($wins('read', 10, 'delivered', 20));
        $this->assertFalse($wins('delivered', 20, 'read', 10));
        $this->assertFalse($wins('success', 10, 'success', 10));
        $this->assertFalse($wins('failed', 20, 'delivered', 10));
        $this->assertFalse($wins('canceled', 20, 'read', 10));
        $this->assertTrue($wins('failed', 20, 'processing', 10));
        $this->assertFalse($wins('failed', 10, 'processing', 20));
        $this->assertTrue($wins('read', 10, 'failed', 20));
        $this->assertFalse($wins('success', 10, 'failed', 20));
    }

    public function test_normalisasi_nomor_dan_nama_kosong(): void
    {
        foreach (['+62 812-3450-0077' => 'a', '6281234500077' => 'b', '081234500077' => 'c', '81234500077' => 'd'] as $phone => $id) {
            $this->send($this->payload('success', ['message_status_id' => $id, 'customer_phone_number' => $phone, 'broadcast_name' => '']))->assertOk();
        }

        $rows = DB::table('everpro_blasts')->orderBy('message_status_id')->get();
        $this->assertSame(array_fill(0, 4, self::PHONE), $rows->pluck('to_number')->all());
        $this->assertSame([null, null, null, null], $rows->pluck('broadcast_name')->all());

        // Nama yang baru muncul di event berikutnya mengisi baris yang sama.
        $this->send($this->payload('delivered', ['message_status_id' => 'a']));
        $this->assertSame('Promo 11.11', DB::table('everpro_blasts')->where('message_status_id', 'a')->sole()->broadcast_name);
    }

    public function test_baris_import_csv_yang_sama_dipakai_bukan_dobel(): void
    {
        $id = DB::table('everpro_blasts')->insertGetId([
            'import_batch_id' => 7, 'broadcast_name' => 'Promo 11.11', 'to_number' => '081234500077', 'blast_status' => 'success',
            'created_at_wib' => '10-11-2026 08:05:27',
        ]);

        $this->send($this->payload('read'))->assertOk();

        $row = DB::table('everpro_blasts')->sole();
        $this->assertSame([$id, 'msg-1', 'amura', 'read', 7], [$row->id, $row->message_status_id, $row->brand, $row->blast_status, $row->import_batch_id]);
    }

    public function test_event_lain_ditandai_selesai_tanpa_diproses(): void
    {
        $this->send(['room_id' => 'r-1', 'customer_phone_number' => self::PHONE, 'text_content' => 'halo kak'], ['event' => 'inbound_message'])->assertOk();

        $this->assertNotNull(DB::table('everpro_callbacks')->sole()->processed_at);
        $this->assertSame(0, DB::table('everpro_blasts')->count());
    }

    public function test_payload_tanpa_id_atau_event_ditolak_422(): void
    {
        $body = json_encode(['event' => 'broadcast_delivery_status']);
        $this->call('POST', '/api/everpro/callback/amura', [], [], [], ['HTTP_X_EVERPRO_SIGNATURE' => EverproCrypto::sign($body, self::CALLBACK_KEY)], $body)->assertStatus(422);
        $this->assertSame(0, DB::table('everpro_callbacks')->count());
    }

    public function test_log_tidak_memuat_nomor_atau_isi_payload(): void
    {
        $logged = [];
        Log::listen(function ($message) use (&$logged) {
            $logged[] = $message->message.' '.json_encode($message->context);
        });

        $this->send($this->payload('success'), ['id' => 'cb-ok']);
        $this->send($this->payload('success'), ['id' => 'cb-gagal', 'encryption_key' => 'key-lain']);
        $this->send($this->payload('success', ['message_status_id' => '']), ['id' => 'cb-kosong']);
        $this->send($this->payload('success'), ['signature' => 'salah']);

        $all = implode("\n", $logged);
        $this->assertStringContainsString('cb-gagal', $all);
        $this->assertStringContainsString('decrypt_failed', $all);
        $this->assertStringContainsString('missing_field', $all);
        $this->assertStringContainsString('bad_signature', $all);
        foreach ([self::PHONE, '81234500077', 'Promo 11.11', '62811989719', self::CALLBACK_KEY, self::ENCRYPTION_KEY] as $secret) {
            $this->assertStringNotContainsString($secret, $all);
        }
        $this->assertSame(['decrypt_failed', 'missing_field'], DB::table('everpro_callbacks')->whereNotNull('error')->orderBy('id')->pluck('error')->all());
    }
}
