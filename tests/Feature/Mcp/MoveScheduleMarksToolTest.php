<?php

namespace Tests\Feature\Mcp;

use App\Mcp\Servers\FairTrackServer;
use App\Mcp\Tools\Write\MoveScheduleMarksTool;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/**
 * move_schedule_marks: tanda CP yang salah tahap dipindah utuh ke tahap yang benar, atau dibatalkan.
 */
class MoveScheduleMarksToolTest extends TestCase
{
    use RefreshDatabase;

    private User $owner;

    private User $indah;

    protected function setUp(): void
    {
        parent::setUp();
        $this->owner = $this->makeUser('fai', 'owner');
        $this->indah = $this->makeUser('indah', 'cs', ['display_name' => 'Indah', 'brand_scope' => 'reglow']);
    }

    private function makeUser(string $username, string $role, array $extra = []): User
    {
        return User::create([
            'username' => $username, 'display_name' => $extra['display_name'] ?? ucfirst($username),
            'password_hash' => Hash::make('rahasia123'), 'role' => $role, 'is_active' => true,
            'must_change_password' => false, ...$extra,
        ]);
    }

    /** @return array<string, mixed>|string */
    private function mcp(User $user, array $args): array|string
    {
        $response = FairTrackServer::actingAs($user)->tool(MoveScheduleMarksTool::class, $args);
        $raw = (new \ReflectionProperty($response, 'response'))->getValue($response)->toArray();
        if (isset($raw['error'])) {
            return (string) $raw['error']['message'];
        }
        $text = $raw['result']['content'][0]['text'];

        return ($raw['result']['isError'] ?? false) ? $text : json_decode($text, true, 512, JSON_THROW_ON_ERROR);
    }

    /** Customer dengan satu order dan jadwal CP4 + CP5 di onboarding. */
    private function seedCustomer(string $phone, array $cp4, array $cp5): int
    {
        $custId = DB::table('customers')->insertGetId(['customer_phone' => $phone, 'customer_name' => "C{$phone}", 'brand' => 'reglow']);
        $orderId = DB::table('orders')->insertGetId(['customer_id' => $custId, 'brand' => 'reglow', 'order_at' => '2026-10-20 10:00:00+07']);
        foreach ([35 => $cp4, 39 => $cp5] as $stage => $fields) {
            DB::table('onboarding')->insert([
                'order_id' => $orderId, 'customer_id' => $custId, 'stage' => $stage, 'scheduled_date' => '2026-12-10', ...$fields,
            ]);
        }

        return $orderId;
    }

    private function wrongCp5(): array
    {
        return ['status' => 'sudah', 'channel' => 'organic_wa', 'contact_status' => 'follow_up_promo',
            'note' => 'salah tahap', 'completed_at' => '2026-12-11 09:54:00+07', 'completed_by' => $this->indah->id];
    }

    public function test_pindah_cp5_ke_cp4_pratinjau_lalu_apply(): void
    {
        $a = $this->seedCustomer('6281200000001', ['status' => 'belum'], $this->wrongCp5());
        $b = $this->seedCustomer('6281200000002', ['status' => 'sudah', 'completed_at' => '2026-12-07 10:00:00+07', 'contact_status' => 'follow_up_promo'], $this->wrongCp5());
        // CP4 ditutup otomatis oleh aturan "sudah dihubungi saat CP5": dianggap kosong.
        $c = $this->seedCustomer('6281200000003', ['status' => 'sudah', 'skip_reason' => 'Sudah dihubungi saat CP5'], $this->wrongCp5());

        $args = ['brand' => 'reglow', 'customers' => ['081200000001', '+62 812-0000-0002', '6281200000003', '6289999999999'],
            'from_stage' => 'CP5', 'to_stage' => 'CP4', 'completed_on' => '2026-12-11', 'cs' => 'Indah'];
        $preview = $this->mcp($this->owner, $args);
        $this->assertFalse($preview['applied']);
        $this->assertSame(2, $preview['diproses']);
        $this->assertSame(1, $preview['dilewati']);
        $this->assertStringContainsString('6289999999999', implode(' ', $preview['warnings']));
        $this->assertSame('sudah', DB::table('onboarding')->where('order_id', $a)->where('stage', 39)->value('status'));

        $this->mcp($this->owner, [...$args, 'apply' => true]);
        foreach ([$a, $c] as $order) {
            $cp4 = DB::table('onboarding')->where('order_id', $order)->where('stage', 35)->first();
            $cp5 = DB::table('onboarding')->where('order_id', $order)->where('stage', 39)->first();
            $this->assertSame(['sudah', 'follow_up_promo', 'salah tahap', $this->indah->id, null],
                [$cp4->status, $cp4->contact_status, $cp4->note, (int) $cp4->completed_by, $cp4->skip_reason]);
            $this->assertNotNull($cp4->completed_at);
            $this->assertSame(['belum', null, null], [$cp5->status, $cp5->completed_at, $cp5->contact_status]);
        }
        // CP4 asli tidak ditimpa, CP5-nya tetap.
        $this->assertSame('sudah', DB::table('onboarding')->where('order_id', $b)->where('stage', 39)->value('status'));
    }

    public function test_reset_dan_saringan(): void
    {
        $a = $this->seedCustomer('6281200000001', ['status' => 'belum'], $this->wrongCp5());

        $other = $this->mcp($this->owner, ['brand' => 'reglow', 'customers' => ['6281200000001'], 'from_stage' => 'CP5', 'action' => 'reset', 'completed_on' => '2026-12-10']);
        $this->assertSame(0, $other['change_count']);

        $this->mcp($this->owner, ['brand' => 'reglow', 'customers' => ['6281200000001'], 'from_stage' => 'CP5', 'action' => 'reset', 'apply' => true]);
        $this->assertSame('belum', DB::table('onboarding')->where('order_id', $a)->where('stage', 39)->value('status'));
        $this->assertSame('belum', DB::table('onboarding')->where('order_id', $a)->where('stage', 35)->value('status'));

        $this->assertStringContainsString('CP3', $this->mcp($this->owner, ['brand' => 'reglow', 'customers' => ['6281200000001'], 'from_stage' => 'CP3', 'to_stage' => 'CP4']));
        $this->assertStringContainsString('tidak ditemukan', $this->mcp($this->owner, ['brand' => 'reglow', 'customers' => ['6281200000001'], 'from_stage' => 'CP5', 'to_stage' => 'CP4', 'cs' => 'Siapa']));
    }
}
