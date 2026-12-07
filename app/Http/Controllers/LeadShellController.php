<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Data kecil untuk kerangka app Lead (Task 2.0). */
class LeadShellController extends Controller
{
    /**
     * Tiga angka di panel kiri halaman Login Lead. Di web hanya setelah login: halaman login
     * terbuka di internet, jadi jumlah order/pelanggan tidak boleh terlihat orang luar.
     * CS aktif = nama retention dengan order 12 bulan terakhir (sama dengan Login.tsx Lead).
     */
    public function loginStats(): JsonResponse
    {
        return response()->json([
            'orders' => DB::table('orders')->count(),
            'customers' => DB::table('customers')->count(),
            'cs_count' => DB::table('orders')
                ->whereRaw("trim(coalesce(cs_retention_name, '')) <> ''")
                ->where('order_at', '>=', now()->subMonths(12))
                ->distinct()->count('cs_retention_name'),
        ]);
    }

    /**
     * Tiga badge sidebar AppShell Lead, query sama dengan desktop: getActiveCount()
     * (deteksiDuplikasiQueries.ts), getReturnAlertCount({brand, isHandled:false})
     * (returnAlertQueries.ts), dan customer tanpa brand (semua brand).
     */
    public function shellCounts(Request $request): JsonResponse
    {
        $brand = $request->validate(['brand' => ['nullable', 'in:amura,reglow']])['brand'] ?? null;

        $duplicates = DB::table('duplicate_detections')
            ->where('is_dismissed', false)
            ->where('match_criteria', '<>', 'different_cs_new')
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->count();
        $returnAlerts = DB::table('return_alerts as ra')
            ->join('orders as o', 'o.id', '=', 'ra.order_id')
            ->where('ra.is_handled', false)
            ->when($brand, fn ($q) => $q->where('o.brand', $brand))
            ->count();

        $pendingPengajuan = DB::table('pengajuans')
            ->where('status', 'pending')
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->count();

        $newIssues = DB::table('issue_reports')
            ->where('status', 'baru')
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->count();

        $deadCustomers = DB::table('dead_customers as dc')
            ->join('customers as c', 'c.id', '=', 'dc.customer_id')
            ->where('dc.status', 'belum_ditindak')
            ->when($brand, fn ($q) => $q->where('c.brand', $brand))
            ->count();

        return response()->json([
            'duplicates' => $duplicates,
            'return_alerts' => $returnAlerts,
            'unassigned' => DB::table('customers')->whereNull('brand')->count(),
            'pending_pengajuan' => $pendingPengajuan,
            'dead_customers' => $deadCustomers,
            'new_issues' => $newIssues,
        ]);
    }
}
