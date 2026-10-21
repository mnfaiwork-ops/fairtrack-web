<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * ETL satu kali (Task 0.3): DB SQLite FairTrack Lead → Postgres FairTrack Web.
 *
 * Tabel & kolom dicocokkan berdasarkan nama. Nilai di-cast mengikuti tipe kolom Postgres
 * (Spec bagian 2): flag 0/1 → boolean, '' → NULL untuk kolom non-teks, tanggal lokal SQLite
 * dibaca sebagai WIB (koneksi pgsql ber-timezone Asia/Jakarta). Insert ON CONFLICT DO NOTHING
 * dengan id asli dipertahankan, jadi aman dijalankan ulang (baris lama dilewati, baris baru
 * masuk). Data asli dijalankan di PC kantor/server, bukan laptop rumah (keputusan #15).
 */
class ImportLead extends Command
{
    protected $signature = 'fairtrack:import-lead
        {path : File fairtrack-lead.db (SQLite)}
        {--dry-run : Jalankan lalu rollback, hanya laporan}';

    protected $description = 'Impor data FairTrack Lead (SQLite) ke database FairTrack Web';

    /** Tabel sumber yang sengaja tidak dibawa (Spec bagian 2). */
    private const SKIP_TABLES = [
        'sqlite_sequence',
        'lead_users', 'cs_users', 'accounts', // digantikan users; akun dibuat ulang
        'cs_db_imports', 'lead_db_imports',   // mati karena merge
        'customer_btyd_next',                 // staging hitung ulang BTYD (feat/btyd), data turunan
    ];

    private const ISO_DATE = '/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/';

    /** @var array<string, int> jumlah nilai tanggal tak terbaca per tabel.kolom */
    private array $badDates = [];

    /** @var array<string, int> baris dilewati karena kolom wajib kosong, per tabel.kolom */
    private array $missingRequired = [];

    /** @var array<string, int> nilai FK yang induknya tidak ada (SQLite tidak menegakkan FK) */
    private array $orphans = [];

    public function handle(): int
    {
        $path = (string) $this->argument('path');
        if (! is_file($path)) {
            $this->error("File tidak ditemukan: {$path}");

            return self::FAILURE;
        }

        config(['database.connections.lead_import' => [
            'driver' => 'sqlite',
            'database' => realpath($path),
            'prefix' => '',
            'foreign_key_constraints' => false,
        ]]);
        $source = DB::connection('lead_import');
        $target = DB::connection();

        $sourceTables = collect($source->select("SELECT name FROM sqlite_master WHERE type = 'table'"))
            ->pluck('name')->all();
        $targetTables = $this->targetTablesInFkOrder($target);

        $rows = [];
        $target->beginTransaction();
        try {
            foreach ($targetTables as $table) {
                if (in_array($table, $sourceTables, true) && ! in_array($table, self::SKIP_TABLES, true)) {
                    $rows[] = $this->importTable($source, $target, $table);
                }
            }
            if ($this->option('dry-run')) {
                $target->rollBack();
            } else {
                // setval() tidak ikut rollback di Postgres, jadi hanya dijalankan saat impor sungguhan.
                $this->resetSequences($target, array_column(array_filter($rows, fn ($r) => $r['inserted'] > 0), 'table'));
                $target->commit();
            }
        } catch (\Throwable $e) {
            $target->rollBack();
            $this->error('Impor dibatalkan, tidak ada data yang tersimpan: '.$e->getMessage());

            return self::FAILURE;
        }

        $this->report($rows, $sourceTables, $targetTables);

        return self::SUCCESS;
    }

    /** @return array{table:string, source:int, inserted:int, skipped:int, dropped:string} */
    private function importTable(Connection $source, Connection $target, string $table): array
    {
        $targetCols = $this->targetColumns($target, $table);
        $sourceCols = collect($source->select("PRAGMA table_info(\"{$table}\")"))->pluck('name')->all();
        $columns = array_values(array_intersect($sourceCols, array_keys($targetCols)));
        $dropped = array_values(array_diff($sourceCols, array_keys($targetCols)));

        // Kolom wajib tanpa default: NULL di sini tidak bisa diisi apa-apa → baris dilewati.
        $required = array_keys(array_filter(
            array_intersect_key($targetCols, array_flip($columns)),
            fn ($c) => ! $c['nullable'] && $c['default'] === null,
        ));
        $foreignKeys = $this->foreignKeysFor($target, $table, $columns);
        $total = 0;
        $inserted = 0;
        $invalid = 0;
        // Batas parameter Postgres 65535 per statement.
        $batchSize = max(1, intdiv(60000, max(1, count($columns))));
        $batch = [];

        $query = $source->table($table)->select($columns)->orderByRaw('rowid');
        foreach ($query->cursor() as $record) {
            $row = [];
            foreach ($columns as $col) {
                $row[$col] = $this->cast($record->{$col}, $targetCols[$col], "{$table}.{$col}");
            }
            $total++;
            // FK yatim: kolom nullable → NULL; kolom wajib → baris dilewati.
            foreach ($foreignKeys as $col => $fk) {
                if ($row[$col] !== null && ! isset($fk['keys'][(string) $row[$col]])) {
                    $this->orphans["{$table}.{$col} → {$fk['parent']}"] = ($this->orphans["{$table}.{$col} → {$fk['parent']}"] ?? 0) + 1;
                    if (! $targetCols[$col]['nullable']) {
                        $invalid++;

                        continue 2;
                    }
                    $row[$col] = null;
                }
            }
            foreach ($required as $col) {
                if ($row[$col] === null) {
                    $this->missingRequired["{$table}.{$col}"] = ($this->missingRequired["{$table}.{$col}"] ?? 0) + 1;
                    $invalid++;

                    continue 2;
                }
            }
            $batch[] = $row;
            if (count($batch) >= $batchSize) {
                $inserted += $target->table($table)->insertOrIgnore($batch);
                $batch = [];
            }
        }
        if ($batch) {
            $inserted += $target->table($table)->insertOrIgnore($batch);
        }

        return [
            'table' => $table,
            'source' => $total,
            'inserted' => $inserted,
            'invalid' => $invalid,
            'skipped' => $total - $inserted - $invalid,
            'dropped' => implode(', ', $dropped),
        ];
    }

    /**
     * FK di tabel target untuk kolom yang diimpor, beserta kunci induk yang sudah ada.
     * Tabel induk sudah terisi lebih dulu (urutan FK) di transaksi yang sama.
     *
     * @return array<string, array{parent:string, keys:array<string, true>}>
     */
    private function foreignKeysFor(Connection $target, string $table, array $columns): array
    {
        $fks = $target->select(
            "SELECT a.attname AS col, c.confrelid::regclass::text AS parent, pa.attname AS parent_col
             FROM pg_constraint c
             JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
             JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
             WHERE c.contype = 'f' AND c.conrelid = ?::regclass",
            [$table],
        );
        $out = [];
        foreach ($fks as $fk) {
            if (in_array($fk->col, $columns, true)) {
                $keys = $target->table($fk->parent)->pluck($fk->parent_col)->map(fn ($v) => (string) $v)->all();
                $out[$fk->col] = ['parent' => $fk->parent, 'keys' => array_fill_keys($keys, true)];
            }
        }

        return $out;
    }

    /**
     * @param  array{type:string, nullable:bool, default:mixed}  $col
     */
    private function cast(mixed $value, array $col, string $where): mixed
    {
        $type = $col['type'];
        $isText = in_array($type, ['text', 'character varying', 'character'], true);

        if ($value === '' && ! $isText) {
            $value = null;
        }
        if ($value === null) {
            return $this->nullOrDefault($col);
        }

        switch ($type) {
            case 'boolean':
                return in_array(strtolower((string) $value), ['1', 'true', 't', 'yes', 'y'], true);
            case 'smallint':
            case 'integer':
            case 'bigint':
                if (is_int($value) || (is_string($value) && preg_match('/^-?\d+$/', $value))) {
                    return $value; // tanpa lewat float: bigint > 2^53 tetap presisi
                }

                return is_numeric($value) ? (int) round((float) $value) : $this->nullOrDefault($col);
            case 'numeric':
            case 'double precision':
            case 'real':
                return is_numeric($value) ? $value : $this->nullOrDefault($col);
            case 'date':
            case 'timestamp with time zone':
            case 'timestamp without time zone':
                $date = $this->normalizeDate(trim((string) $value));
                if ($date !== null) {
                    return $date;
                }
                $this->badDates[$where] = ($this->badDates[$where] ?? 0) + 1;
                return $this->nullOrDefault($col);
            default:
                return is_scalar($value) ? (string) $value : $value;
        }
    }

    /**
     * ISO dibiarkan; format Indonesia DD/MM/YYYY [HH:MM[:SS]] (hari dulu) diubah ke ISO.
     * Tanggal/jam mustahil (mis. 2026-02-30, 0000-00-00, 25:61) dianggap tak terbaca, supaya
     * tidak membatalkan seluruh impor di Postgres.
     */
    private function normalizeDate(string $value): ?string
    {
        // Jam satu digit ('2026-09-01 8:03:14') ada di data asli; dipadatkan jadi '08:03:14'.
        $value = preg_replace('/^(\d{4}-\d{2}-\d{2}[ T])(\d)(?=:)/', '${1}0$2', $value);
        if (preg_match(self::ISO_DATE, $value)) {
            $ok = preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/', $value, $m)
                && checkdate((int) $m[2], (int) $m[3], (int) $m[1])
                && $this->validTime($m[4] ?? 0, $m[5] ?? 0, $m[6] ?? 0);

            return $ok ? $value : null;
        }
        if (preg_match('#^(\d{1,2})/(\d{1,2})/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$#', $value, $m)
            && checkdate((int) $m[2], (int) $m[1], (int) $m[3])
            && $this->validTime($m[4] ?? 0, $m[5] ?? 0, $m[6] ?? 0)) {
            $date = sprintf('%04d-%02d-%02d', $m[3], $m[2], $m[1]);

            return isset($m[4]) ? sprintf('%s %02d:%02d:%02d', $date, $m[4], $m[5], $m[6] ?? 0) : $date;
        }

        return null;
    }

    private function validTime(int|string $h, int|string $i, int|string $s): bool
    {
        return (int) $h < 24 && (int) $i < 60 && (int) $s < 60;
    }

    /** @param  array{nullable:bool, default:mixed}  $col */
    private function nullOrDefault(array $col): mixed
    {
        return $col['nullable'] ? null : $col['default'];
    }

    /** @return array<string, array{type:string, nullable:bool, default:mixed}> */
    private function targetColumns(Connection $target, string $table): array
    {
        $cols = $target->select(
            'SELECT column_name, data_type, is_nullable, column_default
             FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = ?',
            [$table],
        );
        $out = [];
        foreach ($cols as $c) {
            $out[$c->column_name] = [
                'type' => $c->data_type,
                'nullable' => $c->is_nullable === 'YES',
                'default' => $this->parseDefault($c->column_default, $c->data_type, "{$table}.{$c->column_name}", $c->is_nullable === 'YES'),
            ];
        }

        return $out;
    }

    /**
     * Nilai pengganti untuk NULL di kolom NOT NULL: default kolom Postgres. SQLite membiarkan
     * NULL di kolom ber-DEFAULT tanpa NOT NULL; skema Postgres lebih ketat.
     */
    private function parseDefault(?string $default, string $type, string $where, bool $nullable): mixed
    {
        if ($default === null) {
            return null; // NOT NULL tanpa default: biar Postgres menolak, impor dibatalkan
        }
        if (preg_match("/^'(.*)'::/s", $default, $m)) {
            return str_replace("''", "'", $m[1]);
        }
        if (in_array($default, ['true', 'false'], true)) {
            return $default === 'true';
        }
        if (is_numeric($default)) {
            return $default + 0;
        }
        if (preg_match('/^(now\(\)|CURRENT_TIMESTAMP)/i', $default)) {
            return now()->toDateTimeString();
        }
        if (! $nullable && ! str_starts_with($default, 'nextval(')) {
            throw new RuntimeException("Default kolom {$where} tidak dikenali: {$default}");
        }

        return null;
    }

    /** Urutkan tabel target supaya tabel induk (FK) terisi lebih dulu. */
    private function targetTablesInFkOrder(Connection $target): array
    {
        $tables = collect($target->select(
            "SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename"
        ))->pluck('tablename')->all();
        $deps = [];
        foreach ($target->select(
            "SELECT tc.table_name AS child, ccu.table_name AS parent
             FROM information_schema.table_constraints tc
             JOIN information_schema.constraint_column_usage ccu
               ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
             WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema()"
        ) as $fk) {
            if ($fk->child !== $fk->parent) {
                $deps[$fk->child][] = $fk->parent;
            }
        }

        $ordered = [];
        $visit = function (string $t, array $stack = []) use (&$visit, &$ordered, $deps) {
            if (in_array($t, $ordered, true) || in_array($t, $stack, true)) {
                return;
            }
            foreach ($deps[$t] ?? [] as $parent) {
                $visit($parent, [...$stack, $t]);
            }
            $ordered[] = $t;
        };
        foreach ($tables as $t) {
            $visit($t);
        }

        return $ordered;
    }

    /** id dipertahankan dari SQLite, jadi sequence harus dinaikkan ke max(id). */
    private function resetSequences(Connection $target, array $tables): void
    {
        $withId = collect($target->select(
            "SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id'"
        ))->pluck('table_name')->all();
        foreach (array_intersect($tables, $withId) as $table) {
            $seq = $target->selectOne('SELECT pg_get_serial_sequence(?, ?) AS seq', [$table, 'id'])?->seq;
            if ($seq) {
                $target->statement(
                    "SELECT setval(?, COALESCE((SELECT MAX(id) FROM \"{$table}\"), 1), (SELECT MAX(id) IS NOT NULL FROM \"{$table}\"))",
                    [$seq],
                );
            }
        }
    }

    private function report(array $rows, array $sourceTables, array $targetTables): void
    {
        $this->info($this->option('dry-run') ? 'DRY RUN — semua perubahan di-rollback.' : 'Impor selesai.');
        $this->table(
            ['Tabel', 'Baris sumber', 'Masuk', 'Sudah ada/dobel', 'Dilewati (wajib kosong/FK yatim)', 'Kolom sumber tidak dibawa'],
            array_map(fn ($r) => [$r['table'], $r['source'], $r['inserted'], $r['skipped'], $r['invalid'], $r['dropped'] ?: '-'], $rows),
        );

        $skipped = array_values(array_intersect($sourceTables, self::SKIP_TABLES));
        $unmapped = array_values(array_diff($sourceTables, $targetTables, self::SKIP_TABLES));
        if ($skipped) {
            $this->line('Tabel sumber sengaja tidak dibawa: '.implode(', ', $skipped));
        }
        if ($unmapped) {
            $this->warn('Tabel sumber TANPA padanan di FairTrack Web (tidak diimpor): '.implode(', ', $unmapped));
        }
        foreach ($this->badDates as $where => $n) {
            $this->warn("Tanggal tak terbaca di {$where}: {$n} nilai → NULL/default");
        }
        foreach ($this->missingRequired as $where => $n) {
            $this->warn("Baris dilewati karena {$where} kosong: {$n}");
        }
        foreach ($this->orphans as $where => $n) {
            $this->warn("FK yatim {$where} (induk tidak ada): {$n} → NULL, atau baris dilewati kalau kolomnya wajib");
        }
    }
}
