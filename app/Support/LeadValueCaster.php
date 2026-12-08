<?php

namespace App\Support;

use Illuminate\Database\Connection;
use RuntimeException;

/**
 * Cast nilai SQLite FairTrack Lead → tipe kolom PostgreSQL FairTrack Web,
 * plus pembacaan metadata kolom target dan reset sequence.
 * Dipakai bersama oleh ImportLead dan MergeLeadHistory.
 */
class LeadValueCaster
{
    private const ISO_DATE = '/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/';

    /** @var array<string, int> jumlah nilai tanggal tak terbaca per tabel.kolom */
    private array $badDates = [];

    /** @return array<string, int> */
    public function badDates(): array
    {
        return $this->badDates;
    }

    public function resetBadDates(): void
    {
        $this->badDates = [];
    }

    /**
     * @param  array{type:string, nullable:bool, default:mixed}  $col
     */
    public function cast(mixed $value, array $col, string $where): mixed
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
    public function normalizeDate(string $value): ?string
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
    public function nullOrDefault(array $col): mixed
    {
        return $col['nullable'] ? null : $col['default'];
    }

    /** @return array<string, array{type:string, nullable:bool, default:mixed}> */
    public function targetColumns(Connection $target, string $table): array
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

    /**
     * Sinkronkan sequence kolom `id` ke MAX(id) untuk daftar tabel yang diberikan.
     *
     * @param  list<string>  $tables
     */
    public function resetSequences(Connection $target, array $tables): void
    {
        if (! $tables) {
            return;
        }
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
}
