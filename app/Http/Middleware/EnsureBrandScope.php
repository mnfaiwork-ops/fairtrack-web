<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Kunci akun CS yang memiliki users.brand_scope ke brand miliknya di semua endpoint CS.
 * Akun owner, admin, dan akun uji tanpa brand_scope (null) tidak dibatasi.
 */
class EnsureBrandScope
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user || $user->role !== 'cs' || $user->brand_scope === null) {
            return $next($request);
        }

        $scope = $user->brand_scope;

        foreach ([$request->query('brand'), $request->input('brand')] as $brand) {
            if (is_string($brand) && $brand !== '' && $brand !== $scope) {
                return $this->deny($scope);
            }
        }

        foreach (['keys', 'products', 'bundles', 'customers'] as $listKey) {
            $items = $request->input($listKey);
            if (! is_array($items)) {
                continue;
            }
            foreach ($items as $item) {
                if (is_array($item) && isset($item['brand']) && is_string($item['brand']) && $item['brand'] !== '' && $item['brand'] !== $scope) {
                    return $this->deny($scope);
                }
            }
        }

        return $next($request);
    }

    private function deny(string $scope): Response
    {
        return response()->json(['error' => 'Akun CS hanya untuk brand '.ucfirst($scope)], 403);
    }
}
