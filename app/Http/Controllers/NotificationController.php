<?php

namespace App\Http\Controllers;

use App\Support\NotificationFeed;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Pusat Notifikasi Real-Time: isi dari NotificationFeed. */
class NotificationController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $scope = $request->query('scope');
        if ($user->role === 'cs') {
            $scope = 'cs';
        } elseif (! in_array($scope, ['cs', 'lead'], true)) {
            $scope = 'lead';
        }

        $brand = $request->query('brand');
        if (! in_array($brand, ['amura', 'reglow'], true)) {
            $brand = null;
        }

        $items = app(NotificationFeed::class)->items($user, $scope, $brand);

        return response()->json([
            'scope' => $scope,
            'server_time_wib' => now('Asia/Jakarta')->format('Y-m-d H:i:s'),
            'items' => $items,
        ]);
    }
}
