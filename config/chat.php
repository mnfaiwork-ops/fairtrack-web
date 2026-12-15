<?php

/*
 * Chat Prioritas. Customer membuka chat di host publik per brand; brand ditentukan dari host,
 * bukan dari input. Host di daftar ini hanya boleh menjangkau path chat (middleware ChatHost).
 */
$hosts = [];
foreach (explode(',', (string) env('CHAT_HOSTS', 'prioritas.amura.id:amura,prioritas.reglow.id:reglow')) as $pair) {
    [$host, $brand] = array_pad(explode(':', trim($pair)), 2, null);
    if ($host && $brand) {
        $hosts[mb_strtolower($host)] = $brand;
    }
}

return [
    'hosts' => $hosts,
    'online_seconds' => 90,
    'escalate_minutes' => 3,
    'idle_hours' => 2,
    'keep_days' => 45,
];
