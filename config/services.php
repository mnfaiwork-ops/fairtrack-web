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
    'soscom' => [
        'base_url' => env('SOSCOM_API_URL', 'https://wms-api.sinergisuperapp.com'),
        'timeout' => (int) env('SOSCOM_API_TIMEOUT', 60),
        'retry_sleep_ms' => 2000,
        'keys' => [
            'amura' => env('SOSCOM_KEY_AMURA'),
            'reglow' => env('SOSCOM_KEY_REGLOW'),
        ],
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

];
