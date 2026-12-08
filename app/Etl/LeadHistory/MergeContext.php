<?php

namespace App\Etl\LeadHistory;

use App\Soscom\OrderMapper;
use App\Support\LeadValueCaster;
use Illuminate\Database\Connection;

/**
 * State bersama dan helper untuk semua langkah `fairtrack:merge-lead-history`.
 */
class MergeContext
{
    public const AUDIT_NULL_COLUMNS = [
        'updated_by', 'completed_by', 'handled_by', 'contacted_by', 'created_by',
    ];

    /** @var array<string, int> "order_id|reference_no" -> web orders.id */
    public array $orderKeyMap = [];

    /** @var array<string, int> "reference_no" -> web orders.id */
    public array $refOnlyMap = [];

    /** @var array<int, int> lead orders.id -> web orders.id */
    public array $orderMap = [];

    /** @var array<int, int> lead orders.id -> web orders.id (hanya order BARU di run ini) */
    public array $insertedOrders = [];

    /** @var array<string, int> normalized phone -> web customers.id */
    public array $phoneKeyMap = [];

    /** @var array<string, true> normalized phones yang sudah ada di web sebelum run */
    public array $initialWebPhones = [];

    /** @var array<int, int> lead customers.id -> web customers.id */
    public array $customerMap = [];

    /** @var array<int, true> web customer_id yang menerima order baru di A3.4 */
    public array $affectedCustomerIds = [];

    /** @var array<int, int> lead import_batches.id -> web import_batches.id */
    public array $batchMap = [];

    /** @var array<string, int> lower(trim(name/username/alias)) -> web users.id */
    public array $userMap = [];

    /** @var array<int, int> lead return_alerts.id -> web return_alerts.id */
    public array $alertMap = [];

    /** @var array<int, int> lead todos.id -> web todos.id */
    public array $todoMap = [];

    /** @var array<int, int> lead todos.id -> web todos.id (hanya todo BARU di run ini) */
    public array $insertedTodos = [];

    /** @var array<int, int> lead broadcast_lists.id -> web broadcast_lists.id */
    public array $listMap = [];

    /** @var array<int, int> lead broadcast_lists.id -> web broadcast_lists.id (hanya list BARU) */
    public array $insertedLists = [];

    /** @var array<string, array<string, int>> web orders awal untuk cek pengaman >= 2026-10 */
    public array $webOrdersByMonthBrand = [];

    /** @var array<string, array<string, int>> order baru per bulan per brand */
    public array $newOrdersByMonthBrand = [];

    /** @var list<array{table:string, source:int, mapped:int, inserted:int, skipped:int, reason:string, dropped:string}> */
    public array $tableReports = [];

    /** @var list<string> */
    public array $warnings = [];

    /** @var array<string, int> cs_name -> jumlah todo tanpa user_id */
    public array $todosWithoutUser = [];

    /** @var array<string, int> bulan -> jumlah everpro_blasts baru */
    public array $everproByMonth = [];

    public int $everproSkippedDup = 0;

    public int $everproBadDate = 0;

    /** @var array<string, array{web:int, lead:int}> */
    public array $configDiffs = [];

    /** @var array<string, true> tabel yang menerima insert (untuk resetSequences) */
    public array $insertedTables = [];

    /** @var array<string, true> */
    private array $sourceTables;

    /** @var array<string, true> */
    private array $targetTables;

    public function __construct(
        public readonly Connection $source,
        public readonly Connection $target,
        public readonly LeadValueCaster $caster,
    ) {
        $src = collect($source->select("SELECT name FROM sqlite_master WHERE type = 'table'"))
            ->pluck('name')->all();
        $tgt = collect($target->select("SELECT tablename FROM pg_tables WHERE schemaname = current_schema()"))
            ->pluck('tablename')->all();
        $this->sourceTables = array_fill_keys($src, true);
        $this->targetTables = array_fill_keys($tgt, true);
    }

    public function hasBothTables(string $table): bool
    {
        return isset($this->sourceTables[$table]) && isset($this->targetTables[$table]);
    }

    public function hasSourceTable(string $table): bool
    {
        return isset($this->sourceTables[$table]);
    }

    public function hasTargetTable(string $table): bool
    {
        return isset($this->targetTables[$table]);
    }

    /**
     * Siapkan irisan kolom sumber & target untuk satu tabel.
     *
     * @param  list<string>  $exclude  kolom yang sengaja tidak disalin (mis. ['id'])
     * @return array{columns:list<string>, targetCols:array<string, array{type:string, nullable:bool, default:mixed}>, dropped:list<string>}
     */
    public function prepareColumns(string $table, array $exclude = ['id']): array
    {
        $targetCols = $this->caster->targetColumns($this->target, $table);
        $sourceCols = collect($this->source->select("PRAGMA table_info(\"{$table}\")"))->pluck('name')->all();
        $columns = array_values(array_diff(array_intersect($sourceCols, array_keys($targetCols)), $exclude));
        $dropped = array_values(array_diff($sourceCols, array_keys($targetCols)));

        return [
            'columns' => $columns,
            'targetCols' => $targetCols,
            'dropped' => $dropped,
        ];
    }

    /**
     * Cast satu baris sumber untuk daftar kolom tertentu, dan kosongkan kolom audit web.
     *
     * @param  list<string>  $columns
     * @param  array<string, array{type:string, nullable:bool, default:mixed}>  $targetCols
     * @return array<string, mixed>
     */
    public function castRow(object $record, string $table, array $columns, array $targetCols): array
    {
        $row = [];
        foreach ($columns as $col) {
            if (in_array($col, self::AUDIT_NULL_COLUMNS, true)) {
                $row[$col] = null;

                continue;
            }
            $row[$col] = $this->caster->cast($record->{$col} ?? null, $targetCols[$col], "{$table}.{$col}");
        }

        return $row;
    }

    public function batchSize(int $columnCount): int
    {
        return max(1, min(1000, intdiv(60000, max(1, $columnCount))));
    }

    /**
     * Batch INSERT ... RETURNING id di PostgreSQL; mengembalikan list id baru sesuai urutan $rows.
     *
     * @param  list<array<string, mixed>>  $rows
     * @return list<int>
     */
    public function insertReturningIds(string $table, array $rows): array
    {
        if (! $rows) {
            return [];
        }
        $columns = array_keys($rows[0]);
        $colSql = implode(', ', array_map(fn (string $c) => "\"{$c}\"", $columns));
        $rowPlaceholder = '('.implode(', ', array_fill(0, count($columns), '?')).')';
        $valuesSql = implode(', ', array_fill(0, count($rows), $rowPlaceholder));

        $bindings = [];
        foreach ($rows as $row) {
            foreach ($columns as $col) {
                $bindings[] = $row[$col];
            }
        }

        $result = $this->target->select(
            "INSERT INTO \"{$table}\" ({$colSql}) VALUES {$valuesSql} RETURNING id",
            $bindings,
        );
        $this->insertedTables[$table] = true;

        return array_map(fn (object $r) => (int) $r->id, $result);
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     */
    public function insertIgnoreBatch(string $table, array $rows): int
    {
        if (! $rows) {
            return 0;
        }
        $inserted = $this->target->table($table)->insertOrIgnore($rows);
        if ($inserted > 0) {
            $this->insertedTables[$table] = true;
        }

        return $inserted;
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     */
    public function insertBatch(string $table, array $rows): int
    {
        if (! $rows) {
            return 0;
        }
        $this->target->table($table)->insert($rows);
        $this->insertedTables[$table] = true;

        return count($rows);
    }

    public function recordTable(
        string $table,
        int $source,
        int $mapped,
        int $inserted,
        int $skipped,
        string $reason,
        array $dropped,
    ): void {
        $this->tableReports[] = [
            'table' => $table,
            'source' => $source,
            'mapped' => $mapped,
            'inserted' => $inserted,
            'skipped' => $skipped,
            'reason' => $reason,
            'dropped' => implode(', ', $dropped),
        ];
    }

    public function resolveUserId(?string $csName): ?int
    {
        if ($csName === null) {
            return null;
        }
        $key = mb_strtolower(trim($csName));

        return $key === '' ? null : ($this->userMap[$key] ?? null);
    }

    /**
     * Format kanonik `everpro_blasts.created_at_wib` mengikuti ProcessEverproCallback & EverproCsvExporter:
     * "DD-MM-YYYY HH:MM:SS".
     *
     * Mengembalikan:
     * - null  jika input NULL atau string kosong (kolom nullable)
     * - string "DD-MM-YYYY HH:MM:SS" jika terbaca valid
     * - false jika non-kosong tetapi format tanggal/jam tak terbaca
     */
    public static function canonicalWib(?string $raw): string|false|null
    {
        if ($raw === null) {
            return null;
        }
        $s = trim($raw);
        if ($s === '') {
            return null;
        }

        // YYYY-MM-DD[ T]H:MM[:SS]
        if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/', $s, $m)) {
            $y = (int) $m[1];
            $mo = (int) $m[2];
            $d = (int) $m[3];
            $h = isset($m[4]) ? (int) $m[4] : 0;
            $i = isset($m[5]) ? (int) $m[5] : 0;
            $sec = isset($m[6]) ? (int) $m[6] : 0;
            if (checkdate($mo, $d, $y) && $h < 24 && $i < 60 && $sec < 60) {
                return sprintf('%02d-%02d-%04d %02d:%02d:%02d', $d, $mo, $y, $h, $i, $sec);
            }

            return false;
        }

        // DD-MM-YYYY[ T]H:MM[:SS] atau DD/MM/YYYY[ T]H:MM[:SS]
        if (preg_match('#^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$#', $s, $m)) {
            $d = (int) $m[1];
            $mo = (int) $m[2];
            $y = (int) $m[3];
            $h = isset($m[4]) ? (int) $m[4] : 0;
            $i = isset($m[5]) ? (int) $m[5] : 0;
            $sec = isset($m[6]) ? (int) $m[6] : 0;
            if (checkdate($mo, $d, $y) && $h < 24 && $i < 60 && $sec < 60) {
                return sprintf('%02d-%02d-%04d %02d:%02d:%02d', $d, $mo, $y, $h, $i, $sec);
            }

            return false;
        }

        return false;
    }

    public static function normalizePhone(?string $raw): string
    {
        if ($raw === null || trim($raw) === '') {
            return '';
        }

        return OrderMapper::normalizePhone($raw);
    }
}
