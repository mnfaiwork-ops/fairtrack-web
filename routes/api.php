<?php

use App\Http\Controllers\ChatStaffController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\CltvListController;
use App\Http\Controllers\CorongDropOffController;
use App\Http\Controllers\CsToolsController;
use App\Http\Controllers\ConfigController;
use App\Http\Controllers\CsAchievementController;
use App\Http\Controllers\KirimdevSyncController;
use App\Http\Controllers\KirimdevTemplateController;
use App\Http\Controllers\CsDashboardController;
use App\Http\Controllers\CsProductController;
use App\Http\Controllers\CsSegmentController;
use App\Http\Controllers\CustomerController;
use App\Http\Controllers\DeadCustomerController;
use App\Http\Controllers\EverproExportController;
use App\Http\Controllers\FollowUpBulananController;
use App\Http\Controllers\LeadCpScriptController;
use App\Http\Controllers\LeadQueryController;
use App\Http\Controllers\LeadSettingsController;
use App\Http\Controllers\LeadShellController;
use App\Http\Controllers\LeadWriteController;
use App\Http\Controllers\IssueReportController;
use App\Http\Controllers\NotificationController;
use App\Http\Controllers\PushSubscriptionController;
use App\Http\Controllers\OwnerTokenController;
use App\Http\Controllers\PengajuanController;
use App\Http\Controllers\PosController;
use App\Http\Controllers\PreferenceController;
use App\Http\Controllers\ReturnAlertController;
use App\Http\Controllers\ReturnDailyPerCsController;
use App\Http\Controllers\LeadFollowUpBulananController;
use App\Http\Controllers\ScheduleController;
use App\Http\Controllers\SyncController;
use App\Http\Controllers\CsTodoProgramController;
use App\Http\Controllers\LeadTodoProgramController;
use App\Http\Controllers\TodoController;
use App\Http\Controllers\TrackerController;
use App\Http\Controllers\WinbackController;
use App\Http\Controllers\UserController;
use Illuminate\Support\Facades\Route;

// Dimuat dengan middleware "web" + prefix /api (bootstrap/app.php): session cookie satu
// domain (keputusan #12), CSRF lewat header X-XSRF-TOKEN dari cookie XSRF-TOKEN.

// {user} hanya angka: id non-angka ke kolom bigint Postgres akan jadi error 500, bukan 404.
Route::pattern('user', '[0-9]+');
Route::pattern('entry', '[0-9]+');
Route::pattern('scheduleTable', 'onboarding|follow_ups');
Route::pattern('todo', '[0-9]+');
Route::pattern('alert', '[0-9]+');
Route::pattern('customer', '[0-9]+');
Route::pattern('dead', '[0-9]+');
Route::pattern('batch', '[0-9]+');
Route::pattern('list', '[0-9]+');
Route::pattern('import', '[0-9]+');
Route::pattern('segment', '[0-9]+');
Route::pattern('todoCustomer', '[0-9]+');
Route::pattern('program', '[0-9]+');
Route::pattern('token', '[0-9]+');
Route::pattern('pengajuan', '[0-9]+');
Route::pattern('issue', '[0-9]+');

Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:login');

// Endpoint yang tetap boleh dipakai walau password masih sementara.
Route::middleware('role:cs')->group(function () {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::post('/auth/password', [AuthController::class, 'changePassword']);
    Route::post('/auth/avatar', [AuthController::class, 'uploadAvatar'])->middleware('password.changed');
    Route::delete('/auth/avatar', [AuthController::class, 'deleteAvatar'])->middleware('password.changed');
    Route::get('/notifications', [NotificationController::class, 'index'])->middleware('password.changed');
    Route::get('/push/config', [PushSubscriptionController::class, 'config'])->middleware('password.changed');
    Route::post('/push/subscribe', [PushSubscriptionController::class, 'subscribe'])->middleware('password.changed');
    Route::post('/push/unsubscribe', [PushSubscriptionController::class, 'unsubscribe'])->middleware('password.changed');
    Route::post('/push/test', [PushSubscriptionController::class, 'test'])->middleware(['password.changed', 'throttle:6,1']);
});

Route::middleware(['role:admin', 'password.changed'])->group(function () {
    Route::get('/users', [UserController::class, 'index']);
    Route::post('/users', [UserController::class, 'store']);
    Route::post('/users/{user}/reset-password', [UserController::class, 'resetPassword']);
    Route::post('/users/{user}/deactivate', [UserController::class, 'deactivate']);
    Route::post('/users/{user}/activate', [UserController::class, 'activate']);
});

Route::middleware(['role:cs', 'password.changed'])->get('/sync/status', [SyncController::class, 'status']);
Route::middleware(['role:admin', 'password.changed'])->post('/sync/pull-now', [SyncController::class, 'pullNow']);

Route::middleware(['role:cs', 'password.changed'])->group(function () {
    Route::get('/me/preferences/{key}', [PreferenceController::class, 'show']);
    Route::put('/me/preferences/{key}', [PreferenceController::class, 'update']);
});

Route::middleware(['role:cs', 'password.changed', 'brand.scope'])->group(function () {
    Route::get('/cs/dashboard/summary', [CsDashboardController::class, 'summary']);
    Route::get('/cs/dashboard/terancam', [CsDashboardController::class, 'terancam']);
    Route::get('/cs/dashboard/daily', [CsDashboardController::class, 'daily']);
    Route::get('/cs/dashboard/target', [CsDashboardController::class, 'target']);
    Route::get('/cs/dashboard/conversion', [CsDashboardController::class, 'conversion']);
    Route::get('/cs/dashboard/cltv', [CsDashboardController::class, 'cltv']);
    Route::get('/cs/dashboard/segments', [CsDashboardController::class, 'segments']);
    Route::get('/cs/dashboard/daily-revenue', [CsDashboardController::class, 'dailyRevenue']);
    Route::get('/cs/segments/counts', [CsSegmentController::class, 'counts']);
    Route::get('/cs/segments/customers', [CsSegmentController::class, 'customers']);
    Route::post('/cs/segments/preview', [CsSegmentController::class, 'preview']);
    Route::get('/cs/segments/options', [CsSegmentController::class, 'options']);
    Route::get('/cs/saved-segments', [CsSegmentController::class, 'saved']);
    Route::post('/cs/saved-segments', [CsSegmentController::class, 'store']);
    Route::delete('/cs/saved-segments/{segment}', [CsSegmentController::class, 'destroy']);
    Route::post('/cs/saved-segments/{segment}/touch', [CsSegmentController::class, 'touch']);
    Route::get('/cs/products/orders', [CsProductController::class, 'orders']);
    Route::get('/cs/achievements/context', [CsAchievementController::class, 'context']);
    Route::post('/cs/achievements/targets', [CsAchievementController::class, 'saveTarget']);
    Route::post('/cs/achievements', [CsAchievementController::class, 'store']);

    Route::get('/tracker/entries', [TrackerController::class, 'index']);
    Route::post('/tracker/entries', [TrackerController::class, 'store']);
    Route::put('/tracker/entries/{entry}', [TrackerController::class, 'update']);
    Route::delete('/tracker/entries/{entry}', [TrackerController::class, 'destroy']);
    Route::get('/tracker/customers', [TrackerController::class, 'searchCustomers']);

    Route::get('/schedules/{scheduleTable}', [ScheduleController::class, 'index']);
    Route::get('/schedules/{scheduleTable}/counts', [ScheduleController::class, 'counts']);
    Route::get('/schedules/{scheduleTable}/completion', [ScheduleController::class, 'completion']);
    Route::post('/schedules/{scheduleTable}/done', [ScheduleController::class, 'markDone']);
    Route::get('/schedules/{scheduleTable}/scripts', [ScheduleController::class, 'scripts']); // khusus web
    Route::post('/schedules/{scheduleTable}/skip', [ScheduleController::class, 'skip']);

    Route::get('/todos', [TodoController::class, 'index']);
    Route::post('/todos', [TodoController::class, 'store']);
    Route::post('/todos/import', [TodoController::class, 'import']);
    Route::get('/todos/{todo}/customers', [TodoController::class, 'customers']);
    Route::put('/todos/{todo}/status', [TodoController::class, 'updateStatus']);
    Route::post('/todo-customers/{todoCustomer}/contact', [TodoController::class, 'addContact']);

    // Khusus web: To Do Program (T14 + T15)
    Route::get('/todo-programs', [CsTodoProgramController::class, 'index']);
    Route::get('/todo-programs/history', [CsTodoProgramController::class, 'history']);
    Route::get('/todo-programs/insights', [CsTodoProgramController::class, 'insights']);
    Route::get('/todo-programs/{program}/queue', [CsTodoProgramController::class, 'queue']);
    Route::get('/todo-programs/{program}/customers/{todoCustomer}', [CsTodoProgramController::class, 'showCustomer']);
    Route::post('/todo-programs/{program}/customers/{todoCustomer}/sent', [CsTodoProgramController::class, 'markSent']);
    Route::post('/todo-programs/{program}/customers/{todoCustomer}/undo-sent', [CsTodoProgramController::class, 'undoSent']);
    Route::post('/todo-programs/{program}/customers/{todoCustomer}/outcome', [CsTodoProgramController::class, 'saveOutcome']);
    Route::post('/todo-programs/{program}/customers/{todoCustomer}/escalate', [CsTodoProgramController::class, 'escalate']);

    Route::get('/return-alerts', [ReturnAlertController::class, 'index']);
    Route::get('/return-alerts/count', [ReturnAlertController::class, 'count']);
    Route::get('/return-alerts/escalation', [ReturnAlertController::class, 'escalation']);
    Route::post('/return-alerts/{alert}/handle', [ReturnAlertController::class, 'handle']);

    Route::get('/customers', [CustomerController::class, 'index']);
    Route::post('/customers', [CustomerController::class, 'store']);
    Route::get('/customers/by-phone', [CustomerController::class, 'byPhone'])->middleware('throttle:60,1');
    Route::get('/customers/{customer}', [CustomerController::class, 'show']);
    Route::put('/customers/{customer}', [CustomerController::class, 'update']);

    Route::get('/dead-customers', [DeadCustomerController::class, 'index']);
    Route::put('/dead-customers', [DeadCustomerController::class, 'upsert']);
    Route::get('/dead-customers/by-customer/{customer}', [DeadCustomerController::class, 'byCustomer']);
    Route::put('/dead-customers/{dead}/status', [DeadCustomerController::class, 'updateStatus']);

    Route::get('/follow-up-bulanan', [FollowUpBulananController::class, 'index']);

    Route::get('/winback', [WinbackController::class, 'index']);
    Route::post('/winback/done', [WinbackController::class, 'markDone']);
    Route::post('/winback/skip', [WinbackController::class, 'skip']);

    Route::get('/cltv-lists', [CltvListController::class, 'index']);
    Route::get('/cltv-lists/count', [CltvListController::class, 'count']);
    Route::post('/cltv-lists/done', [CltvListController::class, 'markDone']);
    Route::post('/cltv-lists/skip', [CltvListController::class, 'skip']);

    Route::get('/pos/catalog', [PosController::class, 'catalog']);
    Route::post('/pos/catalog/import', [PosController::class, 'import']);
    Route::post('/pos/upload-image', [PosController::class, 'uploadImage']);
    Route::post('/pos/products', [PosController::class, 'storeProduct']);
    Route::put('/pos/products/{product}', [PosController::class, 'updateProduct'])->whereNumber('product');
    Route::delete('/pos/products/{product}', [PosController::class, 'destroyProduct'])->whereNumber('product');
    Route::post('/pos/bundles', [PosController::class, 'storeBundle']);
    Route::put('/pos/bundles/{bundle}', [PosController::class, 'updateBundle'])->whereNumber('bundle');
    Route::delete('/pos/bundles/{bundle}', [PosController::class, 'destroyBundle'])->whereNumber('bundle');

    Route::get('/message-templates', [CsToolsController::class, 'templates']);
    Route::post('/message-templates', [CsToolsController::class, 'storeTemplate']);
    Route::put('/message-templates/{template}', [CsToolsController::class, 'renameTemplate'])->whereNumber('template');
    Route::delete('/message-templates/{template}', [CsToolsController::class, 'destroyTemplate'])->whereNumber('template');

    Route::get('/image-presets', [CsToolsController::class, 'presets']);
    Route::post('/image-presets', [CsToolsController::class, 'storePreset']);
    Route::delete('/image-presets/{preset}', [CsToolsController::class, 'destroyPreset'])->whereNumber('preset');

    Route::get('/cs/pengajuan', [PengajuanController::class, 'csIndex']);
    Route::get('/cs/pengajuan/customers', [PengajuanController::class, 'csCustomers']);
    Route::get('/cs/pengajuan/customers/{customer}/orders', [PengajuanController::class, 'csCustomerOrders']);
    Route::post('/cs/pengajuan', [PengajuanController::class, 'csStore']);
    Route::delete('/cs/pengajuan/{pengajuan}', [PengajuanController::class, 'csDestroy']);
    Route::get('/cs/issues', [IssueReportController::class, 'csIndex']);
    Route::get('/cs/issues/orders', [IssueReportController::class, 'csOrders']);
    Route::post('/cs/issues', [IssueReportController::class, 'csStore']);
    Route::delete('/cs/issues/{issue}', [IssueReportController::class, 'csDestroy']);
});

Route::middleware(['role:admin', 'password.changed'])->group(function () {
    Route::get('/lead/login-stats', [LeadShellController::class, 'loginStats']);
    Route::get('/lead/shell-counts', [LeadShellController::class, 'shellCounts']);
    Route::post('/lead/query', [LeadQueryController::class, 'select'])->middleware('throttle:1200,1');
    Route::get('/lead/everpro/export-csv', [EverproExportController::class, 'exportCsv']);
    Route::post('/lead/everpro/batches', [LeadWriteController::class, 'everproStart']);
    Route::post('/lead/everpro/batches/{batch}/rows', [LeadWriteController::class, 'everproRows']);
    Route::post('/lead/everpro/batches/{batch}/finish', [LeadWriteController::class, 'everproFinish']);
    Route::delete('/lead/everpro/batches/{batch}', [LeadWriteController::class, 'everproDelete']);
    Route::post('/lead/broadcast-lists', [LeadWriteController::class, 'broadcastSave']);
    Route::delete('/lead/broadcast-lists/{list}', [LeadWriteController::class, 'broadcastDelete']);
    Route::post('/lead/blast-exports', [LeadWriteController::class, 'blastExportLog']);
    Route::post('/lead/stock-imports', [LeadWriteController::class, 'stockSave']);
    Route::delete('/lead/stock-imports/{import}', [LeadWriteController::class, 'stockDelete']);
    Route::post('/lead/segments', [LeadWriteController::class, 'segmentSave']);
    Route::delete('/lead/segments/{segment}', [LeadWriteController::class, 'segmentDelete']);
    Route::post('/lead/segments/{segment}/touch', [LeadWriteController::class, 'segmentTouch']);
    Route::get('/lead/kirimdev/status', [KirimdevSyncController::class, 'status']);
    Route::post('/lead/kirimdev/sync', [KirimdevSyncController::class, 'run']);
    Route::get('/lead/kirimdev/templates/access', [KirimdevTemplateController::class, 'access']);
    Route::post('/lead/kirimdev/templates/refresh', [KirimdevTemplateController::class, 'refresh']);
    Route::post('/lead/kirimdev/templates', [KirimdevTemplateController::class, 'store'])->middleware('throttle:120,1');
    Route::put('/lead/sku-prices', [LeadSettingsController::class, 'skuPriceSave']);
    Route::delete('/lead/sku-prices/{id}', [LeadSettingsController::class, 'skuPriceDelete'])->whereNumber('id');
    Route::post('/lead/cs-new-mappings', [LeadSettingsController::class, 'mappingAdd']);
    Route::delete('/lead/cs-new-mappings/{id}', [LeadSettingsController::class, 'mappingRemove'])->whereNumber('id');
    Route::put('/lead/gmv-targets', [LeadSettingsController::class, 'gmvTarget']);
    Route::put('/lead/cs-targets', [LeadSettingsController::class, 'csTarget']);
    Route::put('/lead/broadcast-categories', [LeadSettingsController::class, 'broadcastCategory']);
    Route::put('/lead/duplicate-detections/{id}/close', [LeadSettingsController::class, 'duplicateClose'])->whereNumber('id');
    Route::post('/lead/unassigned/assign', [LeadSettingsController::class, 'unassignedAssign']);
    Route::post('/lead/unassigned/backfill', [LeadSettingsController::class, 'unassignedBackfill']);
    Route::post('/lead/derived/run', [LeadSettingsController::class, 'derivedRun']);
    Route::get('/lead/derived/status', [LeadSettingsController::class, 'derivedStatus']);
    Route::get('/lead/cp-scripts', [LeadCpScriptController::class, 'index']); // khusus web
    Route::put('/lead/cp-scripts', [LeadCpScriptController::class, 'update']); // khusus web
    Route::get('/lead/cp-scripts/effectiveness', [LeadCpScriptController::class, 'effectiveness']); // khusus web
    Route::get('/lead/corong-dropoff', [CorongDropOffController::class, 'show']);
    Route::get('/lead/corong-dropoff/drop-customers', [CorongDropOffController::class, 'dropCustomers']);
    Route::get('/lead/corong-dropoff/sku', [CorongDropOffController::class, 'sku']);
    Route::get('/lead/return-daily-per-cs', [ReturnDailyPerCsController::class, 'show']);
    Route::get('/lead/return-daily-per-cs/orders', [ReturnDailyPerCsController::class, 'orders']);
    // Khusus web: Follow Up Bulanan tab Jatuh Tempo Siklus + kolom segmen dan CP terakhir
    Route::get('/lead/follow-up-bulanan/jatuh-tempo', [LeadFollowUpBulananController::class, 'jatuhTempo']);
    Route::post('/lead/follow-up-bulanan/extra', [LeadFollowUpBulananController::class, 'extra']);
    // Khusus web: To Do Program Lead (T14)
    Route::get('/lead/todo-programs', [LeadTodoProgramController::class, 'index']);
    Route::get('/lead/todo-programs/cs-users', [LeadTodoProgramController::class, 'csUsers']);
    Route::post('/lead/todo-programs/import/preview', [LeadTodoProgramController::class, 'importPreview']);
    Route::post('/lead/todo-programs', [LeadTodoProgramController::class, 'store']);
    Route::get('/lead/todo-programs/{program}/control-room', [LeadTodoProgramController::class, 'controlRoom']);
    Route::get('/lead/todo-programs/{program}/customers', [LeadTodoProgramController::class, 'programCustomers']);
    Route::post('/lead/todo-programs/{program}/reassign', [LeadTodoProgramController::class, 'reassign']);
    Route::post('/lead/todo-programs/{program}/batch', [LeadTodoProgramController::class, 'appendBatch']);
    Route::get('/lead/todo-programs/{program}/customer-search', [LeadTodoProgramController::class, 'customerSearch']);
    Route::post('/lead/todo-programs/{program}/customers/add', [LeadTodoProgramController::class, 'addCustomers']);
    Route::post('/lead/todo-programs/{program}/customers/remove', [LeadTodoProgramController::class, 'removeCustomers']);
    Route::post('/lead/todo-programs/{program}/customers/move', [LeadTodoProgramController::class, 'moveCustomers']);
    Route::get('/lead/todo-programs/{program}/scripts', [LeadTodoProgramController::class, 'scripts']);
    Route::put('/lead/todo-programs/{program}/scripts', [LeadTodoProgramController::class, 'updateScripts']);
    Route::post('/lead/todo-programs/{program}/close', [LeadTodoProgramController::class, 'close']);
    Route::put('/lead/todo-programs/{program}/attribution', [LeadTodoProgramController::class, 'updateAttribution']);
    Route::get('/lead/todo-programs/{program}/export', [LeadTodoProgramController::class, 'exportData']);
    Route::get('/lead/pengajuan', [PengajuanController::class, 'leadIndex']);
    Route::post('/lead/pengajuan/{pengajuan}/review', [PengajuanController::class, 'leadReview']);
    Route::get('/lead/issues', [IssueReportController::class, 'leadIndex']);
    Route::put('/lead/issues/{issue}', [IssueReportController::class, 'leadUpdate']);
    Route::put('/lead/dead-customers/{dead}/status', [DeadCustomerController::class, 'leadUpdateStatus'])->whereNumber('dead');
    Route::delete('/lead/dead-customers/{dead}', [DeadCustomerController::class, 'leadDestroy'])->whereNumber('dead');
    Route::get('/config/{key}', [ConfigController::class, 'show']);
    Route::put('/config/{key}', [ConfigController::class, 'update']);
});

Route::middleware(['role:owner', 'password.changed'])->group(function () {
    Route::delete('/lead/unassigned', [LeadSettingsController::class, 'unassignedDelete']);
    Route::get('/owner/tokens', [OwnerTokenController::class, 'index']);
    Route::post('/owner/tokens/api', [OwnerTokenController::class, 'storeApi']);
    Route::post('/owner/tokens/api/{token}/revoke', [OwnerTokenController::class, 'revokeApi']);
    Route::post('/owner/tokens/mcp', [OwnerTokenController::class, 'storeMcp']);
    Route::post('/owner/tokens/mcp/{token}/revoke', [OwnerTokenController::class, 'revokeMcp']);
});

// Chat Prioritas sisi staf. CS dibatasi ke percakapannya sendiri di controller.
Route::middleware(['role:cs', 'password.changed'])->prefix('chat')->group(function () {
    Route::post('/heartbeat', [ChatStaffController::class, 'heartbeat']);
    Route::get('/conversations', [ChatStaffController::class, 'index']);
    Route::get('/agents', [ChatStaffController::class, 'agents'])->middleware('role:admin');
    Route::get('/conversations/{id}/messages', [ChatStaffController::class, 'messages'])->whereNumber('id');
    Route::post('/conversations/{id}/reply', [ChatStaffController::class, 'reply'])->whereNumber('id');
    Route::post('/conversations/{id}/image', [ChatStaffController::class, 'image'])->whereNumber('id');
    Route::get('/images/{id}', [ChatStaffController::class, 'showImage'])->whereNumber('id');
    Route::post('/conversations/{id}/end', [ChatStaffController::class, 'end'])->whereNumber('id');
    Route::post('/conversations/{id}/assign', [ChatStaffController::class, 'assign'])->whereNumber('id')->middleware('role:admin');
});
