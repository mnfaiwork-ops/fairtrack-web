<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class ChatPrioritasTest extends TestCase
{
    use RefreshDatabase;

    private const AMURA = 'http://prioritas.amura.id/chat-api';

    private const FT = 'http://localhost/api/chat';

    private const PHONE = '081234567890';

    private function user(string $username, string $name, string $role = 'cs', ?string $brand = null): User
    {
        return User::create([
            'username' => $username, 'display_name' => $name, 'role' => $role, 'brand_scope' => $brand,
            'password_hash' => Hash::make('rahasia123'), 'is_active' => true,
        ]);
    }

    private function order(string $csName, string $brand = 'amura', string $at = '2026-11-01 10:00:00'): void
    {
        static $n = 0;
        $n++;
        DB::table('orders')->insert([
            'order_id' => "CH{$n}", 'reference_no' => "CHR{$n}", 'brand' => $brand, 'customer_phone' => '6281234567890',
            'cs_retention_name' => $csName, 'order_at' => $at,
        ]);
    }

    private function online(User $cs): void
    {
        DB::table('chat_cs_presence')->insert(['user_id' => $cs->id, 'seen_at' => now()]);
    }

    /** Mulai chat sebagai customer dan kembalikan token perangkatnya. */
    private function start(string $name = 'Bunda', string $phone = self::PHONE): string
    {
        $response = $this->postJson(self::AMURA.'/start', compact('name', 'phone'))->assertOk()->assertExactJson(['ok' => true]);

        return $response->getCookie('chat_token', false)->getValue();
    }

    private function asCustomer(string $token): static
    {
        return $this->withCredentials()->withUnencryptedCookie('chat_token', $token);
    }

    /** Ganti akun di satu tes: sesi lama dibuang, kalau tidak AuthenticateSession menganggapnya sesi basi. */
    private function staff(User $user): static
    {
        $this->flushSession();

        return $this->actingAs($user);
    }

    private function conversation(): object
    {
        return DB::table('chat_conversations')->orderByDesc('id')->first();
    }

    public function test_chat_host_cannot_reach_fairtrack_and_fairtrack_cannot_reach_chat(): void
    {
        $chatHome = $this->get('http://prioritas.amura.id/chat')->assertOk()
            ->assertSee('Ngobrol langsung dengan CS Amura')
            ->assertHeader('X-Frame-Options', 'DENY')
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('no-store', (string) $chatHome->headers->get('Cache-Control'));
        $this->get('http://prioritas.reglow.id/chat')->assertOk()->assertSee('data-brand="reglow"', false);
        $this->get('http://prioritas.amura.id/')->assertNotFound();
        $this->get('http://ft.sinergisuperapp.com/chat')->assertNotFound();
        $this->get('http://prioritas.amura.id/app/login')->assertNotFound();
        $this->get('http://prioritas.amura.id/api/auth/me')->assertNotFound();
        $this->postJson('http://prioritas.reglow.id/api/lead/query', ['sql' => 'select 1'])->assertNotFound();
        $this->postJson('http://ft.sinergisuperapp.com/chat-api/start', ['name' => 'A', 'phone' => self::PHONE])->assertNotFound();
    }

    public function test_routes_to_the_last_cs_of_that_brand_including_aliases(): void
    {
        $lama = $this->user('lama', 'Nurul');
        $baru = $this->user('baru', 'Putri Fauziah');
        DB::table('cs_alias')->insertOrIgnore(['cs_name' => 'Putri Fauziah', 'alias' => 'Mia']);
        $this->order('Nurul', 'amura', '2026-10-01 10:00:00');
        $this->order('  MIA ', 'amura', '2026-11-01 10:00:00');
        $this->order('Nurul', 'reglow', '2026-12-01 10:00:00');
        $this->online($baru);

        $this->start();

        $this->assertSame($baru->id, $this->conversation()->assigned_cs_id);
        $this->assertSame('waiting_cs', $this->conversation()->status);
        $this->assertNotSame($lama->id, $this->conversation()->assigned_cs_id);
    }

    public function test_offline_cs_and_unknown_number_go_to_the_lead_queue(): void
    {
        $cs = $this->user('nurul', 'Nurul');
        $this->order('Nurul');

        $this->start();
        $this->assertSame([$cs->id, 'waiting_lead', 'last_cs'], [$this->conversation()->assigned_cs_id, $this->conversation()->status, $this->conversation()->route_reason]);

        $this->start('Kakak', '089999999999');
        $this->assertSame([null, 'waiting_lead', 'lead_pool'], [$this->conversation()->assigned_cs_id, $this->conversation()->status, $this->conversation()->route_reason]);
    }

    public function test_messages_stay_with_their_own_device(): void
    {
        $token = $this->start();
        $this->asCustomer($token)->postJson(self::AMURA.'/message', ['body' => 'Halo'])->assertOk();
        $this->asCustomer($token)->getJson(self::AMURA.'/messages')->assertOk()->assertJsonPath('messages.0.body', 'Halo');

        // Perangkat lain dengan nomor yang sama mulai dari kosong.
        $this->unencryptedCookies = [];
        $other = $this->start();
        $this->assertNotSame($token, $other);
        $this->asCustomer($other)->getJson(self::AMURA.'/messages')->assertOk()->assertJsonCount(0, 'messages');
        $this->asCustomer('token-asal')->getJson(self::AMURA.'/messages')->assertUnauthorized();
    }

    public function test_cs_sees_only_their_own_chats_and_lead_can_assign(): void
    {
        $nurul = $this->user('nurul', 'Nurul');
        $lain = $this->user('lain', 'Lain');
        $reglow = $this->user('rg', 'Reglow Saja', 'cs', 'reglow');
        $lead = $this->user('lead', 'Lead', 'admin');
        $this->order('Nurul');
        $this->start();
        $id = $this->conversation()->id;

        $this->staff($lain)->getJson(self::FT.'/conversations')->assertOk()->assertJsonCount(0, 'conversations');
        $this->staff($lain)->getJson(self::FT."/conversations/{$id}/messages")->assertNotFound();
        $this->staff($lain)->postJson(self::FT."/conversations/{$id}/assign", ['cs_id' => $lain->id])->assertForbidden();
        $this->staff($nurul)->getJson(self::FT.'/conversations')->assertOk()->assertJsonCount(1, 'conversations');

        $this->staff($lead)->postJson(self::FT."/conversations/{$id}/assign", ['cs_id' => $reglow->id])->assertStatus(422);
        $this->staff($lead)->postJson(self::FT."/conversations/{$id}/assign", ['cs_id' => $lain->id])->assertOk();
        $this->staff($lain)->postJson(self::FT."/conversations/{$id}/reply", ['body' => 'Siap, Bunda'])->assertOk();
        $this->assertSame('active', $this->conversation()->status);
    }

    public function test_lead_lists_agents_per_brand_and_cs_cannot(): void
    {
        $dina = $this->user('dina', 'Dina', brand: 'amura');
        $this->user('tika', 'Tika', brand: 'reglow');
        $this->online($dina);
        $admin = $this->user('lead', 'Lead', 'admin');

        $this->staff($dina)->getJson(self::FT.'/agents?brand=amura')->assertForbidden();
        $this->staff($admin)->getJson(self::FT.'/agents?brand=amura')->assertOk()
            ->assertExactJson(['agents' => [['id' => $dina->id, 'name' => 'Dina', 'online' => true]]]);
    }

    public function test_sweep_escalates_after_three_minutes_ends_idle_and_purges(): void
    {
        $cs = $this->user('nurul', 'Nurul');
        $this->order('Nurul');
        $this->online($cs);
        $token = $this->start();
        $this->asCustomer($token)->postJson(self::AMURA.'/message', ['body' => 'Halo'])->assertOk();

        $this->travel(2)->minutes();
        $this->artisan('chat:sweep')->assertSuccessful();
        $this->assertSame('waiting_cs', $this->conversation()->status);

        $this->travel(2)->minutes();
        $this->artisan('chat:sweep')->assertSuccessful();
        $this->assertSame('waiting_lead', $this->conversation()->status);

        // Antrean Lead tidak ditutup walau lama.
        $this->travel(5)->hours();
        $this->artisan('chat:sweep')->assertSuccessful();
        $this->assertSame('waiting_lead', $this->conversation()->status);

        $this->staff($cs)->postJson(self::FT.'/conversations/'.$this->conversation()->id.'/reply', ['body' => 'Maaf lama'])->assertOk();
        $this->travel(3)->hours();
        $this->artisan('chat:sweep')->assertSuccessful();
        $this->assertSame('ended', $this->conversation()->status);
        $this->asCustomer($token)->postJson(self::AMURA.'/message', ['body' => 'Masih di sana?'])->assertStatus(409);

        $this->travel(46)->days();
        $this->artisan('chat:sweep')->assertSuccessful();
        $this->assertDatabaseCount('chat_conversations', 0);
        $this->assertDatabaseCount('chat_messages', 0);
    }

    public function test_start_rejects_bad_numbers_bots_and_floods(): void
    {
        $this->postJson(self::AMURA.'/start', ['name' => 'A', 'phone' => '12345'])->assertStatus(422);
        $this->postJson(self::AMURA.'/start', ['name' => 'A', 'phone' => self::PHONE, 'website' => 'http://spam'])->assertStatus(422);
        for ($i = 0; $i < 3; $i++) {
            $this->postJson(self::AMURA.'/start', ['name' => 'A', 'phone' => self::PHONE])->assertOk();
        }
        $this->postJson(self::AMURA.'/start', ['name' => 'A', 'phone' => self::PHONE])->assertStatus(429);
    }

    private function photo(int $w = 40, int $h = 30): UploadedFile
    {
        $im = imagecreatetruecolor($w, $h);
        imagefill($im, 0, 0, imagecolorallocate($im, 200, 90, 40));
        ob_start();
        imagejpeg($im);

        return UploadedFile::fake()->createWithContent('foto.jpg', ob_get_clean());
    }

    public function test_photos_go_both_ways_are_reencoded_and_stay_private(): void
    {
        Storage::fake('local');
        $nurul = $this->user('nurul', 'Nurul');
        $lain = $this->user('lain', 'Lain');
        $this->order('Nurul');
        $token = $this->start();
        $id = $this->conversation()->id;

        $sent = $this->asCustomer($token)->post(self::AMURA.'/image', ['image' => $this->photo()], ['Accept' => 'application/json'])
            ->assertOk()->json('id');
        $path = DB::table('chat_messages')->where('id', $sent)->value('image_path');
        $this->assertStringStartsWith("chat/{$id}/", $path);
        $this->assertStringEndsWith('.webp', $path);
        $this->assertSame(IMAGETYPE_WEBP, getimagesizefromstring(Storage::disk('local')->get($path))[2]);

        $this->asCustomer($token)->getJson(self::AMURA.'/messages')->assertJsonPath('messages.0.image', true)
            ->assertJsonMissing(['image_path' => $path]);
        $this->asCustomer($token)->get(self::AMURA."/image/{$sent}")->assertOk()->assertHeader('Content-Type', 'image/webp')
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->unencryptedCookies = [];
        $this->asCustomer($this->start('Kakak', '089999999999'))->get(self::AMURA."/image/{$sent}")->assertNotFound();

        $this->staff($nurul)->getJson(self::FT."/conversations/{$id}/messages")->assertJsonPath('messages.0.image', true);
        $this->staff($nurul)->get(self::FT."/images/{$sent}")->assertOk()->assertHeader('Content-Type', 'image/webp');
        $this->staff($lain)->get(self::FT."/images/{$sent}")->assertNotFound();

        $this->staff($nurul)->post(self::FT."/conversations/{$id}/image", ['image' => $this->photo()], ['Accept' => 'application/json'])->assertOk();
        $this->staff($nurul)->getJson(self::FT.'/conversations')->assertJsonPath('conversations.0.last_body', 'Mengirim foto');
    }

    public function test_photo_upload_rejects_fakes_and_oversize_files(): void
    {
        Storage::fake('local');
        $token = $this->start();
        $post = fn ($file) => $this->asCustomer($token)->post(self::AMURA.'/image', ['image' => $file], ['Accept' => 'application/json']);

        $post(UploadedFile::fake()->createWithContent('x.jpg', '<?php echo 1;'))->assertStatus(422);
        $post(UploadedFile::fake()->createWithContent('x.jpg', '<svg xmlns="http://www.w3.org/2000/svg"/>'))->assertStatus(422);
        $post(UploadedFile::fake()->create('besar.jpg', 1500, 'image/jpeg'))->assertStatus(422);
        $this->assertDatabaseCount('chat_messages', 0);
        Storage::disk('local')->assertDirectoryEmpty('chat');
    }

    public function test_read_status_follows_who_actually_opened_the_chat(): void
    {
        $nurul = $this->user('nurul', 'Nurul');
        $lead = $this->user('lead', 'Lead', 'admin');
        $this->order('Nurul');
        $token = $this->start();
        $id = $this->conversation()->id;
        $sent = $this->asCustomer($token)->postJson(self::AMURA.'/message', ['body' => 'Halo'])->assertOk()->json('id');

        // Lead mengintip chat milik CS, atau tab staf tersembunyi (tanpa read=1): belum terbaca.
        $this->staff($lead)->getJson(self::FT."/conversations/{$id}/messages?read=1")->assertJsonPath('read_upto', 0);
        $this->staff($nurul)->getJson(self::FT."/conversations/{$id}/messages")->assertJsonPath('read_upto', 0);
        $this->asCustomer($token)->getJson(self::AMURA.'/messages')->assertJsonPath('read_upto', 0);

        // CS yang memegang chat membukanya: pesan customer terbaca.
        $this->staff($nurul)->getJson(self::FT."/conversations/{$id}/messages?read=1")->assertOk();
        $this->asCustomer($token)->getJson(self::AMURA.'/messages')->assertJsonPath('read_upto', $sent);

        // Balasan CS terbaca setelah customer membuka dengan read=1.
        $reply = $this->staff($nurul)->postJson(self::FT."/conversations/{$id}/reply", ['body' => 'Hai Bunda'])->assertOk()->json('id');
        $this->asCustomer($token)->getJson(self::AMURA.'/messages')->assertOk();
        $this->staff($nurul)->getJson(self::FT."/conversations/{$id}/messages")->assertJsonPath('read_upto', 0);
        $this->asCustomer($token)->getJson(self::AMURA.'/messages?read=1')->assertOk();
        $this->staff($nurul)->getJson(self::FT."/conversations/{$id}/messages")->assertJsonPath('read_upto', $reply);
    }

    public function test_purge_deletes_photo_files(): void
    {
        Storage::fake('local');
        $cs = $this->user('nurul', 'Nurul');
        $this->order('Nurul');
        $this->online($cs);
        $token = $this->start();
        $id = $this->conversation()->id;
        $this->asCustomer($token)->post(self::AMURA.'/image', ['image' => $this->photo()], ['Accept' => 'application/json'])->assertOk();
        $path = DB::table('chat_messages')->value('image_path');
        $this->staff($cs)->postJson(self::FT."/conversations/{$id}/end")->assertOk();

        $this->travel(46)->days();
        $this->artisan('chat:sweep')->assertSuccessful();
        Storage::disk('local')->assertMissing($path);
    }
}
