<?php

use App\Http\Middleware\AuthenticateMcpToken;
use App\Mcp\Servers\FairTrackServer;
use App\Models\McpToken;
use Laravel\Mcp\Facades\Mcp;

// Transport lokal (stdio): php artisan mcp:start fairtrack
Mcp::local('fairtrack', FairTrackServer::class);

// Transport remote (Streamable HTTP): POST /mcp dengan Bearer token owner/admin (mcp:read)
Mcp::web('/mcp', FairTrackServer::class)
    ->middleware(['throttle:mcp-ip', AuthenticateMcpToken::class.':'.McpToken::ABILITY_READ, 'throttle:mcp']);
