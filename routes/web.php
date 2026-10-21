<?php

use Illuminate\Support\Facades\Route;

// SPA FairTrack (frontend/, build ke public/app). Lewat middleware "web" supaya cookie
// XSRF-TOKEN terpasang untuk panggilan /api berikutnya. Routing halaman memakai hash (#/...).
Route::get('/', function () {
    $index = public_path('app/index.html');
    abort_unless(is_file($index), 503, 'Frontend belum di-build: cd frontend && npm run build');

    return response(file_get_contents($index), 200, ['Content-Type' => 'text/html; charset=utf-8', 'Cache-Control' => 'no-cache']);
});
