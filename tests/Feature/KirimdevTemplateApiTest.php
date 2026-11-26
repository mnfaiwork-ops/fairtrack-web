<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Tests\TestCase;

class KirimdevTemplateApiTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'kdv_live_palsuPalsuPalsuPalsu1234';

    private const BASE = 'https://api.kirimdev.com/v1';

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.kirimdev.base_url' => self::BASE, 'services.kirimdev.amura' => self::KEY, 'services.kirimdev.reglow' => null]);
        Sleep::fake();
        DB::table('kirimdev_accounts')->insert([
            ['phone_number_id' => 'pn-1', 'brand' => 'amura', 'cs_name' => 'Tia'],
            ['phone_number_id' => 'pn-9', 'brand' => 'reglow', 'cs_name' => 'Dilla'],
        ]);
    }

    private function admin(): User
    {
        return User::create(['username' => 'lead', 'role' => 'admin', 'password_hash' => Hash::make('rahasia123'), 'is_active' => true]);
    }

    private function body(array $over = []): array
    {
        return [
            'phone_number_id' => 'pn-1', 'idempotency_key' => 'batch-1:pn-1',
            'payload' => ['name' => 'promo_des_tia', 'category' => 'MARKETING', 'components' => [['type' => 'BODY', 'text' => 'Halo kak, promo Desember dari Tia.']]],
            'variables' => '{"body":"Halo kak, promo Desember dari {nama_cs}."}', 'match_key' => 'halo kak promo desember dari tia',
            ...$over,
        ];
    }

    public function test_akses_tergantung_key_brand_di_server(): void
    {
        $this->actingAs($this->admin());
        $this->getJson('/api/lead/kirimdev/templates/access?brand=amura')->assertOk()->assertJson(['allowed' => true, 'reason' => null]);
        $this->getJson('/api/lead/kirimdev/templates/access?brand=reglow')->assertOk()->assertJsonPath('allowed', false);
        $this->getJson('/api/lead/kirimdev/templates/access')->assertStatus(422);
    }

    public function test_cs_tidak_boleh_memakai_template_manager(): void
    {
        $cs = User::create(['username' => 'tia', 'role' => 'cs', 'display_name' => 'Tia', 'brand_scope' => 'amura', 'password_hash' => Hash::make('x'), 'is_active' => true]);
        $this->actingAs($cs)->postJson('/api/lead/kirimdev/templates', $this->body())->assertStatus(403);
    }

    public function test_submit_diteruskan_ke_kirimdev_lalu_disimpan_pending(): void
    {
        Http::fake([self::BASE.'/pn-1/templates' => Http::response(['data' => ['id' => 'tpl-77', 'name' => 'promo_des_tia', 'status' => 'pending']], 201)]);

        $this->actingAs($this->admin())->postJson('/api/lead/kirimdev/templates', $this->body())
            ->assertCreated()->assertJson(['id' => 'tpl-77', 'status' => 'pending']);

        Http::assertSent(fn (Request $r) => $r->method() === 'POST'
            && $r->hasHeader('Authorization', 'Bearer '.self::KEY)
            && $r->hasHeader('Idempotency-Key', 'batch-1:pn-1')
            && $r['language'] === 'id' && $r['name'] === 'promo_des_tia');
        $row = DB::table('kirimdev_templates')->where('phone_number_id', 'pn-1')->first();
        $this->assertSame('pending', $row->status);
        $this->assertSame('tpl-77', $row->id);
        $this->assertSame(1, (int) $row->submitted_from_ft);
        $this->assertSame('Halo kak, promo Desember dari Tia.', $row->content);
        $this->assertStringContainsString('{nama_cs}', $row->variables);
    }

    public function test_penolakan_kirimdev_membawa_status_asli(): void
    {
        Http::fake([self::BASE.'/pn-1/templates' => Http::response(['error' => ['code' => 'template_already_exists', 'message' => 'Template already exists']], 409)]);

        $this->actingAs($this->admin())->postJson('/api/lead/kirimdev/templates', $this->body())
            ->assertStatus(502)->assertJson(['kirimdev_status' => 409, 'code' => 'template_already_exists']);
        $this->assertSame(0, DB::table('kirimdev_templates')->count());
    }

    public function test_nomor_tanpa_key_atau_tidak_dikenal_ditolak_tanpa_memanggil_kirimdev(): void
    {
        Http::fake();
        $this->actingAs($this->admin());
        $this->postJson('/api/lead/kirimdev/templates', $this->body(['phone_number_id' => 'pn-9']))->assertStatus(422);
        $this->postJson('/api/lead/kirimdev/templates', $this->body(['phone_number_id' => 'pn-x']))->assertStatus(422);
        $this->postJson('/api/lead/kirimdev/templates', $this->body(['payload' => ['name' => 'Ada Spasi', 'category' => 'MARKETING', 'components' => [['type' => 'BODY']]]]))
            ->assertStatus(422)->assertJsonValidationErrors('payload.name');
        Http::assertNothingSent();
    }

    public function test_refresh_menarik_template_tanpa_menimpa_isi_form_ft(): void
    {
        DB::table('kirimdev_templates')->insert([
            'phone_number_id' => 'pn-1', 'name' => 'promo_des_tia', 'language' => 'id', 'brand' => 'amura', 'status' => 'pending',
            'variables' => '{"body":"{nama_cs}"}', 'submitted_from_ft' => 1,
        ]);
        Http::fake([self::BASE.'/pn-1/templates*' => Http::response(['data' => [
            ['id' => 'tpl-77', 'name' => 'promo_des_tia', 'language' => 'id', 'status' => 'approved', 'category' => 'MARKETING', 'content' => 'Halo', 'created_at' => '2026-11-26T03:00:00Z', 'components' => [['type' => 'BODY', 'text' => 'Halo']]],
            ['id' => 'tpl-78', 'name' => 'sapa_tia', 'language' => 'id', 'status' => 'rejected', 'category' => 'UTILITY', 'content' => 'Hai', 'created_at' => '2026-11-20T03:00:00Z'],
        ], 'has_more' => false])]);

        $this->actingAs($this->admin())->postJson('/api/lead/kirimdev/templates/refresh', ['brand' => 'amura'])
            ->assertOk()->assertJson(['templates' => 2, 'errors' => []]);

        $row = DB::table('kirimdev_templates')->where('name', 'promo_des_tia')->first();
        $this->assertSame('approved', $row->status);
        $this->assertSame('{"body":"{nama_cs}"}', $row->variables);
        $this->assertSame(1, (int) $row->submitted_from_ft);
        $this->assertSame(2, DB::table('kirimdev_templates')->count());
        Http::assertNotSent(fn (Request $r) => str_contains($r->url(), 'pn-9'));
    }
}
