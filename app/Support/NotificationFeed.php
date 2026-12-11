<?php

namespace App\Support;

use App\Cs\CsScope;
use App\Cs\ScheduleGenerator;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Isi notifikasi lonceng untuk CS & Lead/Owner. Dipakai GET /api/notifications dan pengirim Web Push.
 *
 * Sisi CS:
 * - return_alert (urgent): paket bermasalah di jalan yang belum ditangani.
 * - cp_reminder (reminder): pengingat pukul >= 14.00 WIB hari kerja (Senin-Sabtu) untuk jadwal
 *   CP1/CP2/CP4/CP5 yang masih belum selesai hari ini (CP3 dikecualikan).
 * - reward (reward): achievement / badge yang baru tercapai hari ini.
 * - todo_new / todo_due: To Do baru, dan pesan lanjutan Program To Do yang jatuh tempo hari ini.
 *
 * Sisi Lead/Owner:
 * - kpi_drop (urgent): CS yang jumlah order MTD-nya turun >= 15% dibanding periode tanggal sama bulan lalu.
 * - target_lag (reminder): CS atau brand yang realisasi GMV MTD-nya < 70% dari pro-rata target bulanan.
 * - todo_reordered / todo_escalate: CS mencatat order lagi atau minta bantuan di Program To Do (24 jam).
 */
final class NotificationFeed
{
    /**
     * @return list<array<string, mixed>>
     */
    public function items(User $user, string $scope, ?string $brand): array
    {
        return $scope === 'cs' ? $this->csNotifications($user) : $this->leadNotifications($brand);
    }

    private const STAGE_LABELS = [
        0 => 'CP1',
        15 => 'CP2',
        35 => 'CP4',
        39 => 'CP5',
    ];

    /** Samakan dengan ScheduleController::OVERDUE_DAYS agar jadwal histori lama tidak membanjiri notifikasi. */
    private const CP_OVERDUE_DAYS = [0 => 5, 15 => 10, 35 => 7, 39 => 7];

    private const PENGAJUAN_CAT_LABELS = [
        'diskon_ongkir' => 'Diskon Ongkir',
        'diskon_produk' => 'Diskon Produk',
        'gratis_ongkir' => 'Gratis Ongkir',
        'gratis_produk' => 'Gratis Produk',
    ];

    /**
     * @return list<array<string, mixed>>
     */
    private function csNotifications(User $user): array
    {
        $items = [];
        $now = now('Asia/Jakarta');
        $today = $now->toDateString();
        [$scopeSql, $scopeBindings] = CsScope::orders($user);

        // 1. Paket bermasalah di jalan (Return Alert belum ditangani)
        $returns = DB::select(
            "SELECT ra.id, ra.category, ra.reason_return, ra.note,
                    to_char(ra.detected_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS detected_wib,
                    o.awb, o.courier, o.customer_name, o.customer_phone, o.brand
             FROM return_alerts ra
             JOIN orders o ON o.id = ra.order_id
             WHERE NOT ra.is_handled AND {$scopeSql}
             ORDER BY ra.detected_at DESC NULLS LAST, ra.id DESC
             LIMIT 15",
            $scopeBindings
        );

        foreach ($returns as $ra) {
            $courier = $ra->courier ?: 'Kurir';
            $awb = $ra->awb ?: ('#'.$ra->id);
            $reason = $ra->reason_return ?: ($ra->note ?: 'Kendala pengiriman di jalan');
            $cust = trim(($ra->customer_name ?: 'Pelanggan').($ra->customer_phone ? " ({$ra->customer_phone})" : ''));
            $items[] = [
                'key' => "return:{$ra->id}",
                'kind' => 'return_alert',
                'severity' => 'danger',
                'sound' => 'urgent',
                'badge' => 'PAKET BERMASALAH · URGENT',
                'title' => "Paket {$courier} {$awb} bermasalah di jalan",
                'body' => "{$cust} · {$reason}. Segera hubungi sebelum retur.",
                'action_label' => 'Tangani di Return Alert',
                'action_path' => '/return-alert',
                'timestamp' => $ra->detected_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        // 2. Reminder CP hari kerja (Senin=1..Sabtu=6) pukul >= 14.00 WIB, KECUALI CP3 (stage 30)
        $isWorkday = $now->dayOfWeekIso >= 1 && $now->dayOfWeekIso <= 6;
        if ($isWorkday && $now->hour >= 14) {
            $cpCounts = [];
            $onboardingPending = 0;
            $followUpPending = 0;

            $overdueCases = '';
            $overdueBindings = [];
            foreach (self::CP_OVERDUE_DAYS as $s => $days) {
                $overdueCases .= " WHEN {$s} THEN ?::date - substr(t.scheduled_date, 1, 10)::date <= {$days}";
                $overdueBindings[] = $today;
            }

            foreach (['onboarding', 'follow_ups'] as $table) {
                $rows = DB::select(
                    "SELECT t.stage, count(DISTINCT t.order_id) AS n
                     FROM {$table} t
                     JOIN orders o ON o.id = t.order_id
                     WHERE t.status = 'belum'
                       AND t.stage <> ?
                       AND substr(t.scheduled_date, 1, 10) <= ?
                       AND (CASE t.stage{$overdueCases} ELSE true END)
                       AND {$scopeSql}
                     GROUP BY t.stage",
                    [ScheduleGenerator::CP3_STAGE, $today, ...$overdueBindings, ...$scopeBindings]
                );
                foreach ($rows as $r) {
                    $stage = (int) $r->stage;
                    $n = (int) $r->n;
                    if ($n <= 0) {
                        continue;
                    }
                    $label = self::STAGE_LABELS[$stage] ?? "CP(H+{$stage})";
                    $cpCounts[$label] = ($cpCounts[$label] ?? 0) + $n;
                    if ($table === 'onboarding') {
                        $onboardingPending += $n;
                    } else {
                        $followUpPending += $n;
                    }
                }
            }

            $totalPending = array_sum($cpCounts);
            if ($totalPending > 0) {
                ksort($cpCounts);
                $breakdown = collect($cpCounts)->map(fn ($n, $lbl) => "{$n} {$lbl}")->implode(', ');
                $items[] = [
                    'key' => "cp_reminder:{$today}:{$totalPending}",
                    'kind' => 'cp_reminder',
                    'severity' => 'warning',
                    'sound' => 'reminder',
                    'badge' => 'REMINDER CP · 14.00 WIB (SEN–SAB)',
                    'title' => "{$totalPending} jadwal CP hari ini belum diselesaikan",
                    'body' => "{$breakdown} masih menunggu (CP3 dikecualikan dari pengingat). Selesaikan sebelum akhir hari kerja.",
                    'action_label' => $onboardingPending > 0 ? 'Buka Onboarding' : 'Buka Follow Up',
                    'action_path' => $onboardingPending > 0 ? '/onboarding' : '/follow-up',
                    'timestamp' => $today.' 14:00',
                ];
            }
        }

        // 3. Reward / Achievement yang terbuka hari ini
        $csNames = array_values(array_filter(array_unique([
            mb_strtolower(trim((string) $user->display_name)),
            mb_strtolower(trim((string) $user->username)),
        ])));
        if ($csNames !== []) {
            $ph = implode(',', array_fill(0, count($csNames), '?'));
            $achievements = DB::select(
                "SELECT code, count, day, reached_at
                 FROM cs_achievements
                 WHERE lower(trim(cs_name)) IN ({$ph}) AND day = ?
                 ORDER BY reached_at DESC NULLS LAST",
                [...$csNames, $today]
            );
            foreach ($achievements as $ach) {
                $label = ucwords(str_replace(['_', '-'], ' ', (string) $ach->code));
                $items[] = [
                    'key' => "reward:{$ach->day}:{$ach->code}",
                    'kind' => 'reward',
                    'severity' => 'success',
                    'sound' => 'reward',
                    'badge' => 'REWARD & ACHIEVEMENT',
                    'title' => "Achievement Terbuka: {$label}!",
                    'body' => "Tercapai {$ach->count} aktivitas/closing hari ini. Pertahankan performa dan streak harianmu!",
                    'action_label' => 'Lihat Dashboard',
                    'action_path' => '/',
                    'timestamp' => $ach->reached_at ?: $now->format('Y-m-d H:i'),
                ];
            }
        }

        // 4. Notifikasi hasil approval pengajuan milik CS (7 hari terakhir)
        $reviewed = DB::select(
            "SELECT id, category, amount, customer_name, status, reviewed_by_name, review_note,
                    to_char(reviewed_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS reviewed_wib
             FROM pengajuans
             WHERE cs_user_id = ?
               AND status IN ('approved', 'rejected')
               AND reviewed_at >= ?
             ORDER BY reviewed_at DESC
             LIMIT 10",
            [$user->id, $now->copy()->subDays(7)]
        );
        foreach ($reviewed as $p) {
            $catLabel = self::PENGAJUAN_CAT_LABELS[$p->category] ?? ucfirst(str_replace('_', ' ', (string) $p->category));
            $amtFmt = 'Rp '.number_format((int) $p->amount, 0, ',', '.');
            $reviewer = $p->reviewed_by_name ?: 'Lead';
            $notePart = trim((string) ($p->review_note ?? '')) !== '' ? ' · Catatan: '.trim((string) $p->review_note) : '';
            $approved = $p->status === 'approved';
            $items[] = [
                'key' => "pengajuan:{$p->id}:{$p->status}",
                'kind' => $approved ? 'pengajuan_approved' : 'pengajuan_rejected',
                'severity' => $approved ? 'success' : 'warning',
                'sound' => $approved ? 'reward' : 'reminder',
                'badge' => $approved ? 'PENGAJUAN DISETUJUI' : 'PENGAJUAN DITOLAK',
                'title' => $approved
                    ? "Pengajuan {$catLabel} ({$amtFmt}) disetujui!"
                    : "Pengajuan {$catLabel} ({$amtFmt}) ditolak",
                'body' => "Pelanggan {$p->customer_name} · ".($approved ? 'Disetujui' : 'Ditolak')." oleh {$reviewer}{$notePart}",
                'action_label' => 'Lihat Pengajuan',
                'action_path' => '/pengajuan',
                'timestamp' => $p->reviewed_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        // 5. Tanggapan Lead atas laporan issue milik CS (7 hari terakhir)
        $issues = DB::select(
            "SELECT id, order_no, customer_name, status, handled_by_name, lead_note,
                    to_char(handled_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS handled_wib
             FROM issue_reports
             WHERE cs_user_id = ? AND status <> 'baru' AND handled_at >= ?
             ORDER BY handled_at DESC
             LIMIT 10",
            [$user->id, $now->copy()->subDays(7)]
        );
        foreach ($issues as $r) {
            $done = $r->status === 'selesai';
            $notePart = trim((string) ($r->lead_note ?? '')) !== '' ? ' · Catatan: '.trim((string) $r->lead_note) : '';
            $items[] = [
                'key' => "issue:{$r->id}:{$r->status}:{$r->handled_wib}",
                'kind' => 'issue_update',
                'severity' => $done ? 'success' : 'warning',
                'sound' => 'reminder',
                'badge' => $done ? 'LAPORAN ISSUE SELESAI' : 'LAPORAN ISSUE DITINJAU',
                'title' => "Laporan issue order {$r->order_no} ".($done ? 'selesai' : 'sedang ditinjau'),
                'body' => "Pelanggan {$r->customer_name} · oleh ".($r->handled_by_name ?: 'Lead').$notePart,
                'action_label' => 'Lihat Laporan Issue',
                'action_path' => '/laporan-issue',
                'timestamp' => $r->handled_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        // 6. To Do / Program To Do baru milik CS (7 hari terakhir, masih ada customer belum dichat, terkunci ke brand_scope CS)
        $csBrandScope = ($user->role === 'cs' && $user->brand_scope) ? $user->brand_scope : null;
        $csBrandSql = $csBrandScope ? ' AND (t.brand IS NULL OR t.brand = ?) AND (p.brand IS NULL OR p.brand = ?)' : '';
        $csBrandBindings = $csBrandScope ? [$csBrandScope, $csBrandScope] : [];
        $newTodos = DB::select(
            "SELECT t.id, t.program_id, t.title, t.deadline,
                    to_char(t.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_wib,
                    count(tc.id) AS total_count,
                    count(tc.id) FILTER (
                        WHERE CASE WHEN t.program_id IS NOT NULL
                            THEN COALESCE(tc.flow_status, 'belum') = 'belum'
                            ELSE tc.contacted_at IS NULL
                        END
                    ) AS pending_count
             FROM todos t
             JOIN todo_customers tc ON tc.todo_id = t.id
             LEFT JOIN todo_programs p ON p.id = t.program_id
             WHERE t.user_id = ?
               AND t.created_at >= ?
               AND COALESCE(t.status, 'belum') <> 'selesai'
               AND (t.program_id IS NULL OR p.status = 'aktif')
               {$csBrandSql}
             GROUP BY t.id, t.program_id, t.title, t.deadline, t.created_at
             HAVING count(tc.id) FILTER (
                 WHERE CASE WHEN t.program_id IS NOT NULL
                     THEN COALESCE(tc.flow_status, 'belum') = 'belum'
                     ELSE tc.contacted_at IS NULL
                 END
             ) > 0
             ORDER BY t.created_at DESC
             LIMIT 5",
            [$user->id, $now->copy()->subDays(7), ...$csBrandBindings]
        );
        foreach ($newTodos as $td) {
            $isProgram = $td->program_id !== null;
            $deadlinePart = $td->deadline ? " · Deadline Pesan 1 {$td->deadline}" : '';
            $items[] = [
                'key' => "todo_new:{$td->id}",
                'kind' => 'todo_new',
                'severity' => 'warning',
                'sound' => 'reminder',
                'badge' => $isProgram ? 'PROGRAM TO DO BARU' : 'TO DO BARU',
                'title' => "To Do baru: {$td->title}",
                'body' => "{$td->pending_count} dari {$td->total_count} customer belum dichat{$deadlinePart}.",
                'action_label' => 'Buka To Do',
                'action_path' => $isProgram ? "/todo?program={$td->program_id}" : '/todo',
                'timestamp' => $td->created_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        // 7. Program To Do: Pesan berikutnya sudah jatuh tempo hari ini (satu notifikasi per program per hari)
        $dueRows = DB::select(
            "SELECT p.id, p.name, count(*) AS n
             FROM todo_customers tc
             JOIN todos t ON t.id = tc.todo_id
             JOIN todo_programs p ON p.id = t.program_id
             JOIN todo_program_statuses s ON s.program_id = p.id AND s.key = tc.flow_status
             WHERE t.user_id = ?
               AND p.status = 'aktif'
               AND NOT s.is_terminal
               AND tc.next_due_on IS NOT NULL
               AND tc.next_due_on <= ?
               AND tc.next_step_no IS NOT NULL
               AND tc.next_step_no > 1
             GROUP BY p.id, p.name
             ORDER BY p.id DESC
             LIMIT 5",
            [$user->id, $today]
        );
        foreach ($dueRows as $d) {
            $items[] = [
                'key' => "todo_due:{$today}:{$d->id}",
                'kind' => 'todo_due',
                'severity' => 'warning',
                'sound' => 'reminder',
                'badge' => 'PESAN LANJUTAN',
                'title' => "{$d->n} customer siap dichat lagi: {$d->name}",
                'body' => 'Pesan lanjutan sudah jatuh tempo hari ini.',
                'action_label' => 'Buka To Do',
                'action_path' => "/todo?program={$d->id}",
                'timestamp' => $now->format('Y-m-d H:i'),
            ];
        }

        return $items;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function leadNotifications(?string $brand): array
    {
        $items = [];
        $now = now('Asia/Jakarta');
        $curMonth = $now->format('Y-m');
        $curStart = $now->copy()->startOfMonth()->toDateString();
        $curEnd = $now->toDateString();

        $prevBase = $now->copy()->subMonthNoOverflow();
        $prevStart = $prevBase->copy()->startOfMonth()->toDateString();
        $prevEnd = $prevBase->copy()->day(min($now->day, $prevBase->daysInMonth))->toDateString();

        $brandFilter = $brand ? ' AND lower(o.brand) = ?' : '';
        $brandBindings = $brand ? [$brand] : [];

        // 1. Alert CS yang order MTD-nya turun >= 15% dibanding periode sama bulan lalu
        $csCompare = DB::select(
            "WITH base AS (
                SELECT lower(o.brand) AS brand, trim(o.cs_retention_name) AS cs_name,
                       (o.order_at AT TIME ZONE 'Asia/Jakarta')::date AS d
                FROM orders o
                WHERE o.cs_retention_name IS NOT NULL AND trim(o.cs_retention_name) <> ''
                  AND COALESCE(o.status_order, '') NOT IN ('cancelled', 'canceled', 'batal')
                  AND COALESCE(o.status_fulfillment, '') NOT IN ('cancelled', 'request_cancel', 'cancelled_return', 'return', 'returned')
                  AND ((o.order_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN ?::date AND ?::date
                       OR (o.order_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN ?::date AND ?::date)
                  {$brandFilter}
            )
            SELECT brand, cs_name,
                   count(*) FILTER (WHERE d BETWEEN ?::date AND ?::date) AS cur_orders,
                   count(*) FILTER (WHERE d BETWEEN ?::date AND ?::date) AS prev_orders
            FROM base
            GROUP BY brand, cs_name
            HAVING count(*) FILTER (WHERE d BETWEEN ?::date AND ?::date) >= 5",
            [
                $curStart, $curEnd, $prevStart, $prevEnd, ...$brandBindings,
                $curStart, $curEnd, $prevStart, $prevEnd, $prevStart, $prevEnd,
            ]
        );

        foreach ($csCompare as $row) {
            $cur = (int) $row->cur_orders;
            $prev = (int) $row->prev_orders;
            if ($prev <= 0 || $cur >= $prev) {
                continue;
            }
            $dropPct = round((($prev - $cur) / $prev) * 100, 1);
            if ($dropPct < 15.0) {
                continue;
            }
            $brandLabel = ucfirst((string) $row->brand);
            $items[] = [
                'key' => "kpi_drop:{$curMonth}:{$row->brand}:".mb_strtolower($row->cs_name),
                'kind' => 'kpi_drop',
                'severity' => 'danger',
                'sound' => 'urgent',
                'badge' => 'KPI TURUN VS BULAN LALU',
                'title' => "Order CS {$row->cs_name} turun {$dropPct}% vs bulan lalu (MTD)",
                'body' => "Brand {$brandLabel} · MTD {$cur} order dibanding {$prev} order pada periode sama bulan lalu.",
                'action_label' => 'Buka Monitor CS',
                'action_path' => '/monitor-cs',
                'timestamp' => $now->format('Y-m-d H:i'),
            ];
        }

        // 2. Alert CS / Brand yang masih di bawah 70% runrate target bulanan (cs_targets / gmv_targets)
        $dayRatio = max(0.05, $now->day / max(1, $now->daysInMonth));
        $targets = DB::table('cs_targets')
            ->where('month', $curMonth)
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->where('amount', '>', 0)
            ->get();

        if ($targets->isNotEmpty()) {
            $actualRows = DB::select(
                "SELECT lower(o.brand) AS brand, lower(trim(o.cs_retention_name)) AS cs_norm,
                        SUM(COALESCE(o.finance_value, GREATEST(0, COALESCE(o.total, 0) - COALESCE(o.shipping_fee, 0) - COALESCE(o.cod_fee, 0)))) AS gmv
                 FROM orders o
                 WHERE o.cs_retention_name IS NOT NULL
                   AND COALESCE(o.status_order, '') NOT IN ('cancelled', 'canceled', 'batal')
                   AND (o.order_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN ?::date AND ?::date
                   {$brandFilter}
                 GROUP BY 1, 2",
                [$curStart, $curEnd, ...$brandBindings]
            );
            $actualMap = [];
            foreach ($actualRows as $ar) {
                $actualMap[$ar->brand.'|'.$ar->cs_norm] = (float) $ar->gmv;
            }

            $lagging = [];
            foreach ($targets as $t) {
                $expectedNow = (float) $t->amount * $dayRatio;
                $actual = $actualMap[strtolower($t->brand).'|'.mb_strtolower(trim($t->cs_name))] ?? 0.0;
                $pct = $expectedNow > 0 ? round(($actual / $expectedNow) * 100) : 100;
                if ($pct < 70) {
                    $lagging[] = "{$t->cs_name} ({$pct}%)";
                }
            }
            if ($lagging !== []) {
                $countLag = count($lagging);
                $items[] = [
                    'key' => "target_lag:{$curMonth}:".($brand ?? 'all').":{$countLag}",
                    'kind' => 'target_lag',
                    'severity' => 'warning',
                    'sound' => 'reminder',
                    'badge' => 'TARGET BELUM HIT · RUNRATE',
                    'title' => "{$countLag} CS masih di bawah 70% runrate target bulanan",
                    'body' => implode(', ', array_slice($lagging, 0, 5)).($countLag > 5 ? ' dan lainnya' : '').' · Perlu review percepatan target.',
                    'action_label' => 'Buka MoM Runrate',
                    'action_path' => '/mom-runrate',
                    'timestamp' => $now->format('Y-m-d H:i'),
                ];
            }
        }

        // 3. Pengajuan CS yang menunggu approval Lead
        $pending = DB::table('pengajuans')
            ->where('status', 'pending')
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->orderByDesc('id')
            ->get(['id', 'cs_name', 'customer_name', 'category', 'amount', 'created_at']);

        if ($pending->isNotEmpty()) {
            $count = $pending->count();
            $totalAmt = 'Rp '.number_format((int) $pending->sum('amount'), 0, ',', '.');
            $latest = $pending->first();
            $latestCat = self::PENGAJUAN_CAT_LABELS[$latest->category] ?? $latest->category;
            $items[] = [
                'key' => 'pengajuan_pending:'.($brand ?? 'all').":{$latest->id}:{$count}",
                'kind' => 'pengajuan_pending',
                'severity' => 'warning',
                'sound' => 'reminder',
                'badge' => 'APPROVAL PENGAJUAN',
                'title' => "{$count} pengajuan CS menunggu approval",
                'body' => "Total {$totalAmt} · Terbaru dari {$latest->cs_name} ({$latestCat} untuk {$latest->customer_name}).",
                'action_label' => 'Tinjau Pengajuan',
                'action_path' => '/pengajuan',
                'timestamp' => $now->format('Y-m-d H:i'),
            ];
        }

        // 4. Laporan issue produk/pengiriman baru dari CS
        $newIssues = DB::table('issue_reports')
            ->where('status', 'baru')
            ->when($brand, fn ($q) => $q->where('brand', $brand))
            ->orderByDesc('id')
            ->get(['id', 'cs_name', 'customer_name', 'issue_type', 'sku', 'order_no']);

        if ($newIssues->isNotEmpty()) {
            $count = $newIssues->count();
            $latest = $newIssues->first();
            $what = $latest->issue_type === 'produk' ? 'issue produk' : 'issue pengiriman';
            $skuPart = $latest->sku ? " {$latest->sku}" : '';
            $items[] = [
                'key' => 'issue_new:'.($brand ?? 'all').":{$latest->id}:{$count}",
                'kind' => 'issue_new',
                'severity' => 'danger',
                'sound' => 'urgent',
                'badge' => 'LAPORAN ISSUE BARU',
                'title' => "{$count} laporan issue produk/pengiriman belum ditinjau",
                'body' => "Terbaru dari {$latest->cs_name}: {$what}{$skuPart}, order {$latest->order_no} ({$latest->customer_name}).",
                'action_label' => 'Buka Laporan Issue',
                'action_path' => '/laporan-issue',
                'timestamp' => $now->format('Y-m-d H:i'),
            ];
        }

        // 5. Program To Do baru aktif (7 hari terakhir)
        $progBrandSql = $brand ? ' AND p.brand = ?' : '';
        $progBindings = [$now->copy()->subDays(7), ...($brand ? [$brand] : [])];
        $newPrograms = DB::select(
            "SELECT p.id, p.name, p.brand,
                    to_char(p.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_wib,
                    count(DISTINCT t.id) AS cs_count,
                    count(tc.id) AS total_customers,
                    count(tc.id) FILTER (WHERE COALESCE(tc.flow_status, 'belum') <> 'belum') AS contacted_count
             FROM todo_programs p
             LEFT JOIN todos t ON t.program_id = p.id
             LEFT JOIN todo_customers tc ON tc.todo_id = t.id
             WHERE p.status = 'aktif'
               AND p.created_at >= ?
               {$progBrandSql}
             GROUP BY p.id, p.name, p.brand, p.created_at
             ORDER BY p.created_at DESC
             LIMIT 5",
            $progBindings
        );
        foreach ($newPrograms as $p) {
            $items[] = [
                'key' => "todo_program_new:{$p->id}",
                'kind' => 'todo_program_new',
                'severity' => 'warning',
                'sound' => 'reminder',
                'badge' => 'PROGRAM TO DO BARU',
                'title' => "Program To Do baru: {$p->name}",
                'body' => "{$p->cs_count} CS · {$p->total_customers} customer ({$p->contacted_count} sudah dichat).",
                'action_label' => 'Buka Control Room',
                'action_path' => "/todo-control-room?program={$p->id}",
                'timestamp' => $p->created_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        // 6. Batch To Do non-program baru (mis. dari MCP assign_cs_todos, 7 hari terakhir)
        $todoBrandSql = $brand ? ' AND t.brand = ?' : '';
        $todoBatches = DB::select(
            "SELECT t.title, COALESCE(t.brand, '') AS brand,
                    count(DISTINCT t.user_id) AS cs_count,
                    count(tc.id) AS total_customers,
                    to_char(max(t.created_at) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_wib
             FROM todos t
             JOIN todo_customers tc ON tc.todo_id = t.id
             WHERE t.program_id IS NULL
               AND t.created_at >= ?
               {$todoBrandSql}
             GROUP BY t.title, t.brand
             ORDER BY max(t.created_at) DESC
             LIMIT 3",
            $progBindings
        );
        foreach ($todoBatches as $b) {
            $items[] = [
                'key' => 'todo_batch_new:'.$b->brand.':'.substr(md5((string) $b->title), 0, 12),
                'kind' => 'todo_new',
                'severity' => 'warning',
                'sound' => 'reminder',
                'badge' => 'TO DO BARU',
                'title' => "To Do baru dibagikan: {$b->title}",
                'body' => "{$b->cs_count} CS · {$b->total_customers} customer.",
                'action_label' => 'Buka Monitor CS',
                'action_path' => '/monitor-cs',
                'timestamp' => $b->created_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        // 7. Update To Do Program dari CS: order lagi dan eskalasi (24 jam terakhir)
        $evBrandSql = $brand ? ' AND p.brand = ?' : '';
        $events = DB::select(
            "SELECT e.id, e.kind, e.flow_status, e.body, p.id AS program_id, p.name AS program_name,
                    c.customer_name, COALESCE(u.display_name, u.username, t.cs_name) AS cs_name,
                    to_char(e.created_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') AS created_wib
             FROM todo_customer_events e
             JOIN todo_customers tc ON tc.id = e.todo_customer_id
             JOIN todos t ON t.id = tc.todo_id
             JOIN todo_programs p ON p.id = t.program_id
             LEFT JOIN customers c ON c.id = tc.customer_id
             LEFT JOIN users u ON u.id = e.created_by
             WHERE e.created_at >= ?
               AND (e.kind = 'escalate' OR (e.kind = 'outcome' AND e.flow_status = 'reordered'))
               {$evBrandSql}
             ORDER BY e.created_at DESC, e.id DESC
             LIMIT 10",
            [$now->copy()->subDay(), ...($brand ? [$brand] : [])]
        );
        foreach ($events as $e) {
            $escalate = $e->kind === 'escalate';
            $cust = $e->customer_name ?: 'Customer';
            $items[] = [
                'key' => "todo_event:{$e->id}",
                'kind' => $escalate ? 'todo_escalate' : 'todo_reordered',
                'severity' => $escalate ? 'danger' : 'success',
                'sound' => $escalate ? 'urgent' : 'reward',
                'badge' => $escalate ? 'ESKALASI TO DO' : 'ORDER LAGI DARI TO DO',
                'title' => $escalate
                    ? "{$e->cs_name} minta bantuan: {$cust}"
                    : "{$cust} order lagi ({$e->cs_name})",
                'body' => trim(($e->program_name ?? '').($e->body ? ' · '.mb_strimwidth((string) $e->body, 0, 120, '…') : '')),
                'action_label' => 'Buka Control Room',
                'action_path' => "/todo-control-room?program={$e->program_id}",
                'timestamp' => $e->created_wib ?: $now->format('Y-m-d H:i'),
            ];
        }

        return $items;
    }
}
