<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ProfileAvatarAndPengajuanNotifTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $username, string $role, ?string $brand = null): User
    {
        return User::create([
            'username' => $username,
            'display_name' => ucfirst($username),
            'role' => $role,
            'brand_scope' => $brand,
            'password_hash' => Hash::make('Secret123!'),
            'is_active' => true,
        ]);
    }

    public function test_semua_role_bisa_upload_dan_hapus_foto_profil(): void
    {
        $cs = $this->makeUser('cs_av', 'cs', 'amura');

        $img = UploadedFile::fake()->image('me.png', 300, 300);
        $res = $this->actingAs($cs)->post('/api/auth/avatar', ['avatar' => $img]);
        $res->assertOk();

        $path = $res->json('user.avatar_path');
        $this->assertNotNull($path);
        $this->assertStringStartsWith('/images/avatars/user-'.$cs->id.'-', $path);
        $this->assertFileExists(public_path(ltrim($path, '/')));

        // Hapus foto profil
        $del = $this->actingAs($cs)->deleteJson('/api/auth/avatar');
        $del->assertOk()->assertJsonPath('user.avatar_path', null);
        $this->assertFileDoesNotExist(public_path(ltrim($path, '/')));
    }

    public function test_lead_menerima_notifikasi_pengajuan_pending(): void
    {
        $lead = $this->makeUser('lead_notif', 'admin');
        $cs = $this->makeUser('nadia_notif', 'cs', 'amura');

        $cid = DB::table('customers')->insertGetId([
            'customer_name' => 'Ibu Ratna',
            'customer_phone' => '628123456789',
            'brand' => 'amura',
        ]);

        DB::table('pengajuans')->insert([
            'brand' => 'amura',
            'cs_user_id' => $cs->id,
            'cs_name' => 'Nadia',
            'customer_id' => $cid,
            'customer_name' => 'Ibu Ratna',
            'purchase_date' => now('Asia/Jakarta')->toDateString(),
            'category' => 'diskon_ongkir',
            'amount' => 25000,
            'reason' => 'Subsidi ongkir Makassar',
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $leadRes = $this->actingAs($lead)->getJson('/api/notifications?scope=lead&brand=amura')->assertOk();
        $leadKinds = array_column($leadRes->json('items'), 'kind');
        $this->assertContains('pengajuan_pending', $leadKinds);
    }

    public function test_cs_menerima_notifikasi_pengajuan_approved(): void
    {
        $lead = $this->makeUser('lead_notif2', 'admin');
        $cs = $this->makeUser('nadia_notif2', 'cs', 'amura');

        $cid = DB::table('customers')->insertGetId([
            'customer_name' => 'Ibu Ratna',
            'customer_phone' => '628123456789',
            'brand' => 'amura',
        ]);

        DB::table('pengajuans')->insert([
            'brand' => 'amura',
            'cs_user_id' => $cs->id,
            'cs_name' => 'Nadia',
            'customer_id' => $cid,
            'customer_name' => 'Ibu Ratna',
            'purchase_date' => now('Asia/Jakarta')->toDateString(),
            'category' => 'diskon_ongkir',
            'amount' => 25000,
            'reason' => 'Subsidi ongkir Makassar',
            'status' => 'approved',
            'reviewed_by' => $lead->id,
            'reviewed_by_name' => 'Fai',
            'reviewed_at' => now(),
            'review_note' => 'Oke disetujui, kirim hari ini.',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $csRes = $this->actingAs($cs)->getJson('/api/notifications?scope=cs')->assertOk();
        $csItems = $csRes->json('items');
        $approved = collect($csItems)->firstWhere('kind', 'pengajuan_approved');
        $this->assertNotNull($approved);
        $this->assertSame('reward', $approved['sound']);
        $this->assertStringContainsString('Rp 25.000', $approved['title']);
        $this->assertStringContainsString('Oke disetujui, kirim hari ini.', $approved['body']);
    }
}
