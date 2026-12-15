<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Hak SELECT untuk role gateway SQL Lead (fairtrack_lead_ro) di semua tabel bisnis, kecuali tabel
 * akun, sesi, cache, dan antrean. Dipanggil migrasi; jalankan ulang setelah menambah tabel.
 */
class GrantLeadReadonly extends Command
{
    public const ROLE = 'fairtrack_lead_ro';

    /** Tidak pernah boleh dibaca lewat gateway. */
    public const DENIED_TABLES = [
        'users', 'sessions', 'password_reset_tokens', 'user_preferences', 'mcp_tokens', 'api_tokens',
        'cache', 'cache_locks', 'jobs', 'job_batches', 'failed_jobs', 'migrations',
        'chat_visitors', 'chat_conversations', 'chat_messages', 'chat_cs_presence',
    ];

    protected $signature = 'fairtrack:grant-lead-readonly';

    protected $description = 'Beri role baca-saja gateway Lead hak SELECT di tabel bisnis';

    public function handle(): int
    {
        if (! DB::scalar('SELECT 1 FROM pg_roles WHERE rolname = ?', [self::ROLE])) {
            $this->warn('Role '.self::ROLE.' belum ada; lihat database/sql/lead_readonly_role.sql. Dilewati.');

            return self::SUCCESS;
        }

        $tables = array_column(DB::select(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
        ), 'tablename');
        $allowed = array_values(array_diff($tables, self::DENIED_TABLES));
        $role = self::ROLE;

        DB::statement("GRANT USAGE ON SCHEMA public, sqlite_compat TO {$role}");
        DB::statement("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA sqlite_compat TO {$role}");
        DB::statement("GRANT SELECT ON ALL TABLES IN SCHEMA sqlite_compat TO {$role}");
        DB::statement('REVOKE ALL ON '.implode(', ', array_map(fn ($t) => '"'.$t.'"', $tables))." FROM {$role}");
        DB::statement('GRANT SELECT ON '.implode(', ', array_map(fn ($t) => '"'.$t.'"', $allowed))." TO {$role}");

        $this->info('SELECT diberikan di '.count($allowed).' tabel; ditolak: '.implode(', ', array_intersect(self::DENIED_TABLES, $tables)));

        return self::SUCCESS;
    }
}
