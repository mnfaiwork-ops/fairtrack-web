<?php

use App\Http\Controllers\EverproCallbackController;
use Illuminate\Support\Facades\Route;

Route::post('/everpro/callback/{brand}', [EverproCallbackController::class, 'receive'])->whereIn('brand', ['amura', 'reglow']);
