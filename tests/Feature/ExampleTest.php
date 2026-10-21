<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Halaman utama menyajikan SPA (frontend/ di-build ke public/app). */
class ExampleTest extends TestCase
{
    public function test_root_menyajikan_spa_dan_cookie_xsrf(): void
    {
        if (! is_file(public_path('app/index.html'))) {
            $this->markTestSkipped('Frontend belum di-build (cd frontend && npm run build)');
        }

        $this->get('/')
            ->assertOk()
            ->assertSee('<div id="root"></div>', false)
            ->assertCookie('XSRF-TOKEN');
    }
}
