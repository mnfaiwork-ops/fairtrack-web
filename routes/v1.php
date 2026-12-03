<?php

use App\Http\Controllers\Api\V1\ExternalReadApiController;
use App\Http\Middleware\AuthenticateApiToken;
use App\Models\ApiToken;
use Illuminate\Support\Facades\Route;

// Seluruh endpoint /api/v1 bersifat stateless & read-only di koneksi pgsql_lead_ro (SET TRANSACTION READ ONLY).
Route::middleware([AuthenticateApiToken::class.':none', 'throttle:ext-api'])
    ->get('/me', [ExternalReadApiController::class, 'me']);

Route::middleware([AuthenticateApiToken::class.':'.ApiToken::SCOPE_KPI_READ, 'throttle:ext-api'])->group(function () {
    Route::get('/kpi/dashboard', [ExternalReadApiController::class, 'dashboardKpi']);
    Route::get('/kpi/mom-runrate', [ExternalReadApiController::class, 'momRunrate']);
});

Route::middleware([AuthenticateApiToken::class.':'.ApiToken::SCOPE_CS_READ, 'throttle:ext-api'])
    ->get('/cs/monitor', [ExternalReadApiController::class, 'csMonitor']);

Route::middleware([AuthenticateApiToken::class.':'.ApiToken::SCOPE_CUSTOMERS_READ, 'throttle:ext-api'])->group(function () {
    Route::get('/rfm-cltv/summary', [ExternalReadApiController::class, 'rfmCltvSummary']);
    Route::get('/customers', [ExternalReadApiController::class, 'customers']);
});

Route::middleware([AuthenticateApiToken::class.':'.ApiToken::SCOPE_ORDERS_READ, 'throttle:ext-api'])->group(function () {
    Route::get('/orders', [ExternalReadApiController::class, 'orders']);
    Route::get('/orders/unassigned', [ExternalReadApiController::class, 'unassignedOrders']);
    Route::get('/return-alerts', [ExternalReadApiController::class, 'returnAlerts']);
});

Route::middleware([AuthenticateApiToken::class.':'.ApiToken::SCOPE_STOCK_READ, 'throttle:ext-api'])
    ->get('/stock/snapshot', [ExternalReadApiController::class, 'stockSnapshot']);

Route::middleware([AuthenticateApiToken::class.':'.ApiToken::SCOPE_SYNC_READ, 'throttle:ext-api'])->group(function () {
    Route::get('/sync-broadcast/status', [ExternalReadApiController::class, 'syncBroadcastStatus']);
    Route::get('/everpro/blasts', [ExternalReadApiController::class, 'everproBlasts']);
});
