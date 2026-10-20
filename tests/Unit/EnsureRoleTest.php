<?php

namespace Tests\Unit;

use App\Http\Middleware\EnsureRole;
use App\Models\User;
use Illuminate\Http\Request;
use Tests\TestCase;

class EnsureRoleTest extends TestCase
{
    private function runMiddleware(?User $user, string $minimumRole): int
    {
        $request = Request::create('/api/test');
        $request->setUserResolver(fn () => $user);

        $response = (new EnsureRole)->handle($request, fn () => response()->json(['ok' => true]), $minimumRole);

        return $response->getStatusCode();
    }

    private function user(string $role, bool $active = true): User
    {
        return new User(['role' => $role, 'is_active' => $active]);
    }

    public function test_tanpa_login_401(): void
    {
        $this->assertSame(401, $this->runMiddleware(null, 'cs'));
    }

    public function test_akun_nonaktif_401(): void
    {
        $this->assertSame(401, $this->runMiddleware($this->user('cs', false), 'cs'));
    }

    public function test_cs_boleh_endpoint_cs(): void
    {
        $this->assertSame(200, $this->runMiddleware($this->user('cs'), 'cs'));
    }

    public function test_cs_ditolak_endpoint_admin(): void
    {
        $this->assertSame(403, $this->runMiddleware($this->user('cs'), 'admin'));
    }

    public function test_admin_boleh_endpoint_admin_dan_cs(): void
    {
        $this->assertSame(200, $this->runMiddleware($this->user('admin'), 'admin'));
        $this->assertSame(200, $this->runMiddleware($this->user('admin'), 'cs'));
    }

    public function test_owner_lolos_semua(): void
    {
        foreach (['cs', 'admin', 'owner'] as $role) {
            $this->assertSame(200, $this->runMiddleware($this->user('owner'), $role), "owner gagal di role:$role");
        }
    }

    public function test_admin_ditolak_endpoint_owner(): void
    {
        $this->assertSame(403, $this->runMiddleware($this->user('admin'), 'owner'));
    }

    public function test_role_tak_dikenal_ditolak(): void
    {
        $this->assertSame(403, $this->runMiddleware($this->user('superuser'), 'cs'));
    }
}
