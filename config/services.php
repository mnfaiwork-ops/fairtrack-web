<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Mailgun, Postmark, AWS and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    // Soscom Open API (WMS). Satu key per brand: data dibatasi ke client pemilik key.
    // Node untuk fairtrack:derived-refresh. Dibaca lewat config karena env() kosong setelah config:cache.
    'node_bin' => env('NODE_BIN', 'node'),

    'soscom' => [
        'base_url' => env('SOSCOM_API_URL', 'https://wms-api.sinergisuperapp.com'),
        'timeout' => (int) env('SOSCOM_API_TIMEOUT', 60),
        'retry_sleep_ms' => 2000,
        'keys' => [
            'amura' => env('SOSCOM_KEY_AMURA'),
            'reglow' => env('SOSCOM_KEY_REGLOW'),
        ],
    ],

    // Notifikasi browser (Web Push). Kunci VAPID dibuat sekali dengan `php artisan fairtrack:webpush-keys`.
    // Kunci privat hanya di .env server; kunci publik boleh dikirim ke browser.
    'webpush' => [
        'public_key' => env('WEBPUSH_PUBLIC_KEY'),
        'private_key' => env('WEBPUSH_PRIVATE_KEY'),
        'subject' => env('WEBPUSH_SUBJECT', 'https://ft.sinergisuperapp.com'),
    ],

    // Kirimdev API. Satu key per brand, hanya di server (jangan pernah lewat VITE_).
    'kirimdev' => [
        'base_url' => env('KIRIMDEV_API_URL', 'https://api.kirimdev.com/v1'),
        'amura' => env('KIRIMDEV_KEY_AMURA'),
        'reglow' => env('KIRIMDEV_KEY_REGLOW'),
    ],

    // Everpro Chat Open API. Akun per brand: callback key untuk signature, encryption key untuk encrypted_data.
    'everpro' => [
        'base_url' => env('EVERPRO_API_URL', 'https://client-api-sandbox.everpro.id'),
        'amura' => [
            'client_key' => env('EVERPRO_CLIENT_KEY_AMURA'),
            'client_secret' => env('EVERPRO_CLIENT_SECRET_AMURA'),
            'callback_key' => env('EVERPRO_CALLBACK_KEY_AMURA'),
            'encryption_key' => env('EVERPRO_ENCRYPTION_KEY_AMURA'),
        ],
        'reglow' => [
            'client_key' => env('EVERPRO_CLIENT_KEY_REGLOW'),
            'client_secret' => env('EVERPRO_CLIENT_SECRET_REGLOW'),
            'callback_key' => env('EVERPRO_CALLBACK_KEY_REGLOW'),
            'encryption_key' => env('EVERPRO_ENCRYPTION_KEY_REGLOW'),
        ],
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

];
