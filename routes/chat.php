<?php

use App\Http\Controllers\ChatPublicController;
use Illuminate\Support\Facades\Route;

// Publik dan tanpa sesi FT. Customer dikenali lewat token perangkat di cookie httpOnly.
Route::post('/start', [ChatPublicController::class, 'start'])->middleware('throttle:5,60,chat-start');
Route::get('/messages', [ChatPublicController::class, 'messages'])->middleware('throttle:120,1,chat-poll');
Route::post('/message', [ChatPublicController::class, 'send'])->middleware('throttle:60,1,chat-send');
Route::post('/image', [ChatPublicController::class, 'image'])->middleware('throttle:20,1,chat-image');
Route::get('/image/{id}', [ChatPublicController::class, 'showImage'])->whereNumber('id')->middleware('throttle:240,1,chat-poll');
