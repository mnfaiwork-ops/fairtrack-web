<?php

namespace App\Console\Commands;

use App\Soscom\OrderMapper;
use Illuminate\Console\Command;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;

/**
 * Menggabungkan pekerjaan CS dari DB Lead desktop (berisi laporan CS yang sudah diimpor) ke server,
 * supaya pekerjaan sejak ETL tidak muncul lagi sebagai belum saat CS pindah ke web. Aman diulang.
 * Baris yang sudah dikerjakan di web (updated_by, handled_by, contacted_by terisi) tidak ditimpa.
 */
class MergeDesktopStatus extends Command
{
    protected $signature = 'fairtrack:merge-desktop-status
        {path : File fairtrack-lead.db (SQLite)}
        {--dry-run : Jalankan lalu rollback, hanya laporan}';

    protected $description = 'Gabungkan status kerja CS dari DB Lead desktop ke server';

    private const CHUNK = 500;

    private const SCHEDULE_FIELDS = ['channel', 'everpro_info', 'note', 'skip_reason', 'completed_at', 'contact_status'];

    /** @var array<string, int> order Lead "order_id|reference_no" dan "reference_no" ke id server */
    private array $orderIds = [];

    /** @var array<int, int> id order di file ke id server */
    private array $orderMap = [];

    /** @var array<int, int> id pelanggan di file ke id server */
    private array $customerMap = [];

    /** @var array<string, int> nama CS (huruf kecil) ke id akun */
    private array $userIds = [];

    /** @var array<string, array<string, int>> */
    private array $report = [];

    public function handle(): int
    {
        $path = (string) $this->argument('path');
        if (! is_file($path)) {
            $this->error("File tidak ditemukan: {$path}");

            return self::FAILURE;
        }
        config(['database.connections.lead_merge' => [
            'driver' => 'sqlite', 'database' => realpath($path), 'prefix' => '', 'foreign_key_constraints' => false,
        ]]);
        $source = DB::connection('lead_merge');

        $this->loadMaps($source);

        DB::beginTransaction();
        try {
            foreach (['onboarding', 'follow_ups'] as $table) {
                $this->mergeSchedule($source, $table);
            }
            $alertMap = $this->mergeReturnAlerts($source);
            $this->mergeReturnEvents($source, $alertMap);
            $this->mergeTracker($source);
            $this->mergeDeadCustomers($source);
            $this->mergeTodos($source);
            $this->mergeAchievements($source);
        } catch (\Throwable $e) {
            DB::rollBack();
            throw $e;
        }

        if ($this->option('dry-run')) {
            DB::rollBack();
            $this->warn('Dry-run: tidak ada yang disimpan.');
        } else {
            DB::commit();
        }

        $rows = [];
        foreach ($this->report as $table => $counts) {
            foreach ($counts as $what => $n) {
                $rows[] = [$table, $what, $n];
            }
        }
        $this->table(['Tabel', 'Hasil', 'Baris'], $rows);

        return self::SUCCESS;
    }

    private function count(string $table, string $what, int $n = 1): void
    {
        $this->report[$table][$what] = ($this->report[$table][$what] ?? 0) + $n;
    }

    private function loadMaps(Connection $source): void
    {
        foreach (DB::table('orders')->select('id', 'order_id', 'reference_no')->cursor() as $o) {
            $this->orderIds["{$o->order_id}|{$o->reference_no}"] = $o->id;
            $this->orderIds[(string) $o->reference_no] ??= $o->id;
        }
        foreach ($source->table('orders')->select('id', 'order_id', 'reference_no')->cursor() as $o) {
            $id = $this->orderIds["{$o->order_id}|{$o->reference_no}"] ?? $this->orderIds[(string) $o->reference_no] ?? null;
            if ($id) {
                $this->orderMap[$o->id] = $id;
            }
        }
        $phones = [];
        foreach (DB::table('customers')->select('id', 'customer_phone')->orderBy('id')->cursor() as $c) {
            $norm = OrderMapper::normalizePhone((string) ($c->customer_phone ?? ''));
            if ($norm !== '') {
                $phones[$norm] ??= (int) $c->id;
            }
        }
        foreach ($source->table('customers')->select('id', 'customer_phone')->cursor() as $c) {
            $norm = OrderMapper::normalizePhone((string) ($c->customer_phone ?? ''));
            if ($norm !== '' && isset($phones[$norm])) {
                $this->customerMap[$c->id] = $phones[$norm];
            }
        }
        foreach (DB::table('users')->whereNotNull('display_name')->get(['id', 'display_name']) as $u) {
            $this->userIds[mb_strtolower(trim($u->display_name))] = $u->id;
        }
    }

    /**
     * Tabel jadwal punya baris kembar per (order, tahap), jadi jumlah per status yang disamakan:
     * sudah di file mengisi baris server yang belum sudah; skip di file hanya mengisi baris belum.
     */
    private function mergeSchedule(Connection $source, string $table): void
    {
        $target = [];
        foreach (DB::table($table)->select('id', 'order_id', 'stage', 'status', 'updated_by')->cursor() as $r) {
            $target["{$r->order_id}|{$r->stage}"][$r->status][] = $r;
        }

        $wanted = [];
        $rows = $source->table($table)->whereIn('status', ['sudah', 'skip'])->orderBy('completed_at')->orderBy('id')->cursor();
        foreach ($rows as $r) {
            if (! isset($this->orderMap[$r->order_id])) {
                $this->count($table, 'order tidak ada di server');

                continue;
            }
            $wanted[$this->orderMap[$r->order_id].'|'.$r->stage][$r->status][] = $r;
        }

        foreach ($wanted as $key => $byStatus) {
            [$orderId] = explode('|', $key);
            $rows = $target[$key] ?? [];
            if (! $rows) {
                // Tahap yang tidak dibuat server: pekerjaan CS tetap dibawa, skip tidak perlu.
                foreach ($byStatus['sudah'] ?? [] as $r) {
                    DB::table($table)->insert([
                        ...$this->scheduleFields($r), 'order_id' => $orderId, 'stage' => $r->stage, 'status' => 'sudah',
                        'customer_id' => $this->customerMap[$r->customer_id] ?? null, 'scheduled_date' => $r->scheduled_date,
                    ]);
                    $this->count($table, 'sudah, baris baru');
                }

                continue;
            }

            $free = fn (string $status) => array_values(array_filter($rows[$status] ?? [], fn ($row) => $row->updated_by === null));
            $belum = $free('belum');
            $skip = $free('skip');

            $sudahFile = $byStatus['sudah'] ?? [];
            $need = max(0, count($sudahFile) - count($rows['sudah'] ?? []));
            foreach ($need > 0 ? array_slice($sudahFile, -$need) : [] as $r) {
                $was = $belum ? 'belum' : 'skip';
                $row = array_shift($belum) ?? array_shift($skip);
                if (! $row) {
                    break;
                }
                DB::table($table)->where('id', $row->id)->update([...$this->scheduleFields($r), 'status' => 'sudah']);
                $this->count($table, "{$was} jadi sudah");
            }

            $skipFile = $byStatus['skip'] ?? [];
            $need = max(0, count($skipFile) - count($rows['skip'] ?? []));
            foreach (array_slice($skipFile, 0, $need) as $r) {
                $row = array_shift($belum);
                if (! $row) {
                    break;
                }
                DB::table($table)->where('id', $row->id)->update([...$this->scheduleFields($r), 'status' => 'skip']);
                $this->count($table, 'belum jadi skip');
            }
        }
        $this->count($table, 'selesai diperiksa', count($wanted));
    }

    private function scheduleFields(object $r): array
    {
        $fields = [];
        foreach (self::SCHEDULE_FIELDS as $f) {
            $fields[$f] = $r->{$f} ?? null;
        }

        return [...$fields, 'updated_at' => $r->updated_at ?? now()];
    }

    /** @return array<int, int> id alert di file ke id server */
    private function mergeReturnAlerts(Connection $source): array
    {
        $target = [];
        foreach (DB::table('return_alerts')->select('id', 'order_id', 'category', 'is_handled', 'handled_by')->cursor() as $r) {
            $target["{$r->order_id}|{$r->category}"][] = $r;
        }
        $map = [];
        foreach ($source->table('return_alerts')->cursor() as $r) {
            $orderId = $this->orderMap[$r->order_id] ?? null;
            $rows = $orderId ? ($target["{$orderId}|{$r->category}"] ?? []) : [];
            if (! $rows) {
                $this->count('return_alerts', 'tidak ada di server');

                continue;
            }
            $map[$r->id] = $rows[0]->id;
            if (! $r->is_handled) {
                continue;
            }
            foreach ($rows as $row) {
                if (! $row->is_handled && $row->handled_by === null) {
                    DB::table('return_alerts')->where('id', $row->id)->update([
                        'is_handled' => true, 'handling_note' => $r->handling_note, 'handled_at' => $r->handled_at, 'resolution' => $r->resolution,
                    ]);
                    $row->is_handled = true;
                    $this->count('return_alerts', 'jadi ditangani');
                }
            }
        }

        return $map;
    }

    private function mergeReturnEvents(Connection $source, array $alertMap): void
    {
        $batch = [];
        foreach ($source->table('return_handling_events')->cursor() as $r) {
            $orderId = $this->orderMap[$r->order_id] ?? null;
            if (! $orderId) {
                $this->count('return_handling_events', 'order tidak ada di server');

                continue;
            }
            $batch[] = [
                'alert_id' => $alertMap[$r->alert_id] ?? null, 'order_id' => $orderId, 'customer_id' => $this->customerMap[$r->customer_id] ?? null,
                'resolution' => $r->resolution, 'note' => $r->note, 'handled_at' => $r->handled_at,
            ];
        }
        $added = 0;
        foreach (array_chunk($batch, self::CHUNK) as $chunk) {
            $added += DB::table('return_handling_events')->insertOrIgnore($chunk);
        }
        $this->count('return_handling_events', 'baris baru', $added);
    }

    private function mergeTracker(Connection $source): void
    {
        $key = fn ($cs, $phone, $date, $created) => implode('|', [$cs, $phone, $date, $created]);
        $seen = [];
        $existing = DB::table('daily_tracker')
            ->selectRaw("cs_name, customer_phone, track_date, to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created")->cursor();
        foreach ($existing as $r) {
            $seen[$key($r->cs_name, $r->customer_phone, $r->track_date, $r->created)] = true;
        }

        $batch = [];
        foreach ($source->table('daily_tracker')->cursor() as $r) {
            $k = $key($r->cs_name, $r->customer_phone, $r->track_date, $r->created_at);
            if (isset($seen[$k])) {
                continue;
            }
            $seen[$k] = true;
            $batch[] = [
                'track_date' => $r->track_date, 'customer_id' => $this->customerMap[$r->customer_id] ?? null,
                'customer_name' => $r->customer_name, 'customer_phone' => $r->customer_phone, 'channel' => $r->channel,
                'status' => $r->status, 'note' => $r->note, 'cs_name' => $r->cs_name, 'created_at' => $r->created_at,
                'user_id' => $this->userIds[mb_strtolower(trim((string) $r->cs_name))] ?? null,
            ];
        }
        foreach (array_chunk($batch, self::CHUNK) as $chunk) {
            DB::table('daily_tracker')->insert($chunk);
        }
        $this->count('daily_tracker', 'baris baru', count($batch));
    }

    /** Badge dan target hari lalu menjaga streak dan rekor CS tetap jalan setelah pindah ke web. */
    private function mergeAchievements(Connection $source): void
    {
        foreach (['cs_achievements', 'cs_achievement_targets'] as $table) {
            if (! $source->getSchemaBuilder()->hasTable($table)) {
                continue;
            }
            $rows = $source->table($table)->get()->map(fn ($r) => (array) $r)->all();
            $added = 0;
            foreach (array_chunk($rows, self::CHUNK) as $chunk) {
                $added += DB::table($table)->insertOrIgnore($chunk);
            }
            $this->count($table, 'baris baru', $added);
        }
    }

    private function mergeDeadCustomers(Connection $source): void
    {
        foreach ($source->table('dead_customers')->cursor() as $r) {
            $customerId = $this->customerMap[$r->customer_id] ?? null;
            if (! $customerId) {
                $this->count('dead_customers', 'pelanggan tidak ada di server');

                continue;
            }
            $fields = [
                'category' => $r->category, 'custom_reason' => $r->custom_reason, 'note' => $r->note, 'status' => $r->status,
                'flagged_by' => $r->flagged_by, 'flagged_at' => $r->flagged_at, 'updated_at' => $r->updated_at, 'resolved_at' => $r->resolved_at,
            ];
            $row = DB::table('dead_customers')->where('customer_id', $customerId)->first(['id', 'status', 'updated_by']);
            if (! $row) {
                DB::table('dead_customers')->insert([...$fields, 'customer_id' => $customerId]);
                $this->count('dead_customers', 'baris baru');
            } elseif ($row->updated_by === null && $row->status !== $r->status) {
                DB::table('dead_customers')->where('id', $row->id)->update($fields);
                $this->count('dead_customers', 'status berubah');
            }
        }
    }

    private function mergeTodos(Connection $source): void
    {
        $todoMap = [];
        foreach ($source->table('todos')->cursor() as $r) {
            $row = $r->source_key
                ? DB::table('todos')->where('source_key', $r->source_key)->first(['id', 'status', 'updated_by'])
                : DB::table('todos')->where('title', $r->title)->where('cs_name', $r->cs_name)->first(['id', 'status', 'updated_by']);
            if ($row) {
                $todoMap[$r->id] = $row->id;
                if ($row->updated_by === null && $row->status !== $r->status) {
                    DB::table('todos')->where('id', $row->id)->update(['status' => $r->status, 'updated_at' => $r->updated_at]);
                    $this->count('todos', 'status berubah');
                }

                continue;
            }
            $todoMap[$r->id] = DB::table('todos')->insertGetId([
                'title' => $r->title, 'description' => $r->description, 'source_segment' => $r->source_segment, 'deadline' => $r->deadline,
                'priority' => $r->priority, 'status' => $r->status, 'brand' => $r->brand, 'cs_name' => $r->cs_name, 'source_key' => $r->source_key,
                'created_at' => $r->created_at, 'updated_at' => $r->updated_at,
                'user_id' => $this->userIds[mb_strtolower(trim((string) $r->cs_name))] ?? null,
            ]);
            $this->count('todos', 'baris baru');
        }

        // Baris lama tanpa source_key dicocokkan lewat (to do, pelanggan).
        $target = [];
        foreach (DB::table('todo_customers')->select('id', 'todo_id', 'customer_id', 'source_key', 'contacted_at', 'contacted_by')->cursor() as $r) {
            $target["{$r->todo_id}|{$r->customer_id}"] = $r;
            if ($r->source_key) {
                $target[$r->source_key] = $r;
            }
        }
        foreach ($source->table('todo_customers')->cursor() as $r) {
            $todoId = $todoMap[$r->todo_id] ?? null;
            $customerId = $this->customerMap[$r->customer_id] ?? null;
            $row = ($r->source_key ? ($target[$r->source_key] ?? null) : null) ?? $target["{$todoId}|{$customerId}"] ?? null;
            if ($row) {
                if ($r->contacted_at && ! $row->contacted_at && $row->contacted_by === null) {
                    DB::table('todo_customers')->where('id', $row->id)->update([
                        'contacted_at' => $r->contacted_at, 'status' => $r->status, 'channel' => $r->channel, 'note' => $r->note, 'cs_name' => $r->cs_name,
                    ]);
                    $row->contacted_at = $r->contacted_at;
                    $this->count('todo_customers', 'jadi dikontak');
                }

                continue;
            }
            // Tanpa source_key berarti baris ETL lama yang pelanggannya berbeda id, bukan baris baru.
            if (! $r->source_key || ! $todoId || ! $customerId) {
                $this->count('todo_customers', 'dilewati, tidak ada pasangan');

                continue;
            }
            DB::table('todo_customers')->insert([
                'todo_id' => $todoId, 'customer_id' => $customerId, 'note' => $r->note, 'contacted_at' => $r->contacted_at,
                'status' => $r->status, 'channel' => $r->channel, 'cs_name' => $r->cs_name, 'source_key' => $r->source_key,
            ]);
            $this->count('todo_customers', 'baris baru');
        }
    }
}
