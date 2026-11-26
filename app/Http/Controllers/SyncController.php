<?php

namespace App\Http\Controllers;

use App\Soscom\SyncRunner;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Status pull Soscom (sync_runs) dan tombol "Tarik sekarang" (Spec 4.1, Task 1.3). */
class SyncController extends Controller
{
    private const BRANDS = ['amura', 'reglow'];

    public function status(Request $request): JsonResponse
    {
        $user = $request->user();
        $isAdmin = in_array($user->role, ['owner', 'admin'], true);
        $allowedBrands = ($user->role === 'cs' && $user->brand_scope !== null)
            ? [$user->brand_scope]
            : self::BRANDS;

        $brands = array_values(array_map(function (string $brand) use ($isAdmin) {
            $last = DB::table('sync_runs')->where('brand', $brand)->orderByDesc('started_at')->orderByDesc('id')->first();
            $lastSuccess = DB::table('sync_runs')->where('brand', $brand)->where('status', 'success')->max('finished_at');

            return [
                'brand' => $brand,
                'last_run' => $last ? $this->toApi($last, $isAdmin) : null,
                'last_success_at' => $this->iso($lastSuccess),
            ];
        }, $allowedBrands));

        $runs = DB::table('sync_runs')
            ->whereIn('brand', $allowedBrands)
            ->orderByDesc('started_at')
            ->orderByDesc('id')
            ->limit(50)
            ->get();

        return response()->json(['brands' => $brands, 'runs' => $runs->map(fn ($r) => $this->toApi($r, $isAdmin))->values()]);
    }

    public function pullNow(Request $request, SyncRunner $runner): JsonResponse
    {
        $data = $request->validate(['brand' => ['nullable', Rule::in(self::BRANDS)]]);

        $results = [];
        foreach (isset($data['brand']) ? [$data['brand']] : self::BRANDS as $brand) {
            $results[] = ['brand' => $brand, ...$runner->run($brand, 'manual')];
        }
        $busy = collect($results)->contains('status', 'busy');

        return response()->json(['results' => $results], $busy ? 409 : 200);
    }

    private function toApi(object $run, bool $includeRawError = true): array
    {
        $error = $run->error;
        if (! $includeRawError && $error !== null && $error !== '') {
            $error = 'Sinkronisasi gagal';
        }

        return [
            'id' => $run->id,
            'brand' => $run->brand,
            'layer' => $run->layer,
            'start_date' => $run->start_date,
            'end_date' => $run->end_date,
            'status' => $run->status,
            'rows_fetched' => (int) $run->rows_fetched,
            'rows_upserted' => (int) $run->rows_upserted,
            'error' => $error,
            'started_at' => $this->iso($run->started_at),
            'finished_at' => $this->iso($run->finished_at),
        ];
    }

    private function iso(?string $value): ?string
    {
        return $value === null ? null : Carbon::parse($value)->setTimezone(config('app.timezone'))->toIso8601String();
    }
}
