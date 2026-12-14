<?php

namespace App\Mcp\Servers;

use App\Mcp\Tools\Read\GetCsMonitorTool;
use App\Mcp\Tools\Read\GetDashboardKpiTool;
use App\Mcp\Tools\Read\GetDeadCustomerSuggestionsTool;
use App\Mcp\Tools\Read\GetForecastTool;
use App\Mcp\Tools\Read\GetMomRunrateTool;
use App\Mcp\Tools\Read\GetReturnAlertsTool;
use App\Mcp\Tools\Read\GetRfmCltvSummaryTool;
use App\Mcp\Tools\Read\GetStockSnapshotTool;
use App\Mcp\Tools\Read\GetSyncAndBroadcastStatusTool;
use App\Mcp\Tools\Read\GetTodoProgramsTool;
use App\Mcp\Tools\Read\GetUnassignedOrdersTool;
use App\Mcp\Tools\Read\ListAccountsTool;
use App\Mcp\Tools\Read\QueryLeadReadonlyTool;
use App\Mcp\Tools\Write\AssignCsTodosTool;
use App\Mcp\Tools\Write\CreateAccountsTool;
use App\Mcp\Tools\Write\FlagDeadCustomersTool;
use App\Mcp\Tools\Write\LinkManualTrackerEntriesTool;
use App\Mcp\Tools\Write\LinkTodosToProgramTool;
use App\Mcp\Tools\Write\ManageBroadcastListsTool;
use App\Mcp\Tools\Write\ManageCsAliasTool;
use App\Mcp\Tools\Write\ManageCsPairsTool;
use App\Mcp\Tools\Write\ManageCsTodoCustomersTool;
use App\Mcp\Tools\Write\ManagePosBundlesTool;
use App\Mcp\Tools\Write\ManagePosProductsTool;
use App\Mcp\Tools\Write\ManageCpScriptsTool;
use App\Mcp\Tools\Write\ManageTodoProgramTool;
use App\Mcp\Tools\Write\MoveScheduleMarksTool;
use App\Mcp\Tools\Write\RecordCsWorkTool;
use App\Mcp\Tools\Write\ResetAccountPasswordsTool;
use App\Mcp\Tools\Write\SetSkuPricesTool;
use App\Mcp\Tools\Write\SetTargetsTool;
use Laravel\Mcp\Server;
use Laravel\Mcp\Server\Attributes\Instructions;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Attributes\Version;

#[Name('FairTrack Web')]
#[Version('1.1.0')]
#[Instructions(<<<'MARKDOWN'
    FairTrack Web MCP Server untuk Owner dan CRM Lead. Tool baca untuk owner/admin; tool tulis (setup) hanya untuk owner dengan token mcp:write. Tool To Do (assign_cs_todos, manage_cs_todo_customers, link_todos_to_program, manage_todo_program) dan manage_broadcast_lists juga untuk owner/admin dengan token mcp:todo; admin dengan brand_scope hanya di brand-nya.

    Aturan bisnis FairTrack:
    - Brand: `amura` dan `reglow`.
    - Zona waktu: Asia/Jakarta (WIB).
    - Hari bisnis berakhir pukul 14.00 WIB; order setelah 14.00 masuk hari berikutnya, dan Minggu pindah ke Senin.
    - Order sah: bukan batal dan bukan retur.
    - GMV Finance: order batal bernilai 0, order retur tetap dihitung.
    - Tool baca (get_*, query_lead_readonly) berjalan lewat role PostgreSQL `fairtrack_lead_ro` (read-only).
    - Gunakan tool terstruktur terlebih dahulu sebelum memakai `query_lead_readonly`.
    - To Do Program (progres per program dan per CS, perlu perhatian, naskah, daftar customer): `get_todo_programs`.
      Tabel To Do Program tidak terbuka untuk `query_lead_readonly`.
    - Ubah isi customer To Do yang sudah tayang, tiga jalur:
      1. Tambah ke program yang ada: `manage_cs_todo_customers` action=add_customers (program_id atau todo_id),
         atau `assign_cs_todos` dengan program_id. Tanpa program_id, assign_cs_todos membuat program baru.
      2. Pindah antar program: `manage_cs_todo_customers` action=move_customers (baris utuh, riwayat dan atribusi ikut;
         close_empty_source=true merapikan To Do/program sumber yang kosong). Pindah antar CS dalam satu program:
         `manage_todo_program` action=reassign.
      3. Keluarkan: `manage_cs_todo_customers` action=delete_customers untuk yang belum dihubungi; yang sudah dihubungi
         tandai flow_status=dead + cs_note lewat action=update_customers.
    - Tanda checkpoint Onboarding/Follow Up yang salah tahap (mis. CS menandai CP5 padahal CP4): `move_schedule_marks`
      (action=move ke tahap yang benar, atau action=reset untuk membatalkan). Saring dengan completed_on dan cs.
    - Entri manual Daily Report yang sebenarnya pekerjaan CP (CS tidak menandai di Onboarding/Follow Up):
      `link_manual_tracker_entries` (date_from wajib, cs opsional). Entri baru sudah otomatis terhubung saat disimpan.
    - Kerja CS di luar FT (sheet manual saat FT down): `record_cs_work`. cp = tanda CP selesai/skip per key
      tabel:order_id:stage atas nama CS dan dengan jam aslinya; todo = Tandai terkirim (sent_steps + sent_at) lalu hasil
      (flow_status, customer_reply, cs_note) per todo_customers.id. Jangan pakai update_customers untuk pesan terkirim.
    - Saat menyusun broadcast harian atau To Do: panggil `get_dead_customer_suggestions` untuk brand itu, tunjukkan
      jumlah per segmen dan beberapa contoh, lalu tanya pengguna. Hanya kalau setuju: `flag_dead_customers` (pratinjau, lalu apply=true).
    - List broadcast (sama dengan halaman Cek Broadcast): `manage_broadcast_lists`. Upload list baru dengan action=save;
      nomor yang ternyata gagal kirim (mis. saldo habis) keluarkan dengan action=remove_phones, jangan hapus dan upload ulang list.

    Tool tulis (set_sku_prices, set_targets, manage_cs_pairs, manage_cs_alias, create_accounts, reset_account_passwords, manage_pos_products, manage_pos_bundles, assign_cs_todos, manage_cs_todo_customers, link_todos_to_program, manage_todo_program, move_schedule_marks, link_manual_tracker_entries, record_cs_work, flag_dead_customers, manage_broadcast_lists):
    - Selalu panggil dulu tanpa apply (pratinjau), tunjukkan perubahan dan peringatan ke pengguna, lalu panggil lagi
      dengan apply=true hanya setelah pengguna menyetujui pratinjau itu.
    - Akun CS terhubung ke datanya lewat nama: display_name akun = nama CS retensi di order (tanpa beda huruf/spasi),
      ditambah alias di cs_alias. Cek list_accounts sebelum membuat akun.
    - Password sementara dari create_accounts / reset_account_passwords hanya tampil sekali; jangan ditulis ulang
      ke file atau pesan lain selain jawaban ke pengguna.
MARKDOWN)]
class FairTrackServer extends Server
{
    // Semua tool muat dalam satu halaman tools/list (bawaan 15); sebagian client tidak mengikuti nextCursor.
    public int $defaultPaginationLength = 50;

    protected array $tools = [
        GetDashboardKpiTool::class,
        GetCsMonitorTool::class,
        GetRfmCltvSummaryTool::class,
        GetReturnAlertsTool::class,
        GetUnassignedOrdersTool::class,
        GetStockSnapshotTool::class,
        GetMomRunrateTool::class,
        GetForecastTool::class,
        GetSyncAndBroadcastStatusTool::class,
        QueryLeadReadonlyTool::class,
        ListAccountsTool::class,
        GetTodoProgramsTool::class,
        GetDeadCustomerSuggestionsTool::class,
        SetSkuPricesTool::class,
        SetTargetsTool::class,
        ManageCsPairsTool::class,
        ManageCsAliasTool::class,
        CreateAccountsTool::class,
        ResetAccountPasswordsTool::class,
        ManagePosProductsTool::class,
        ManagePosBundlesTool::class,
        AssignCsTodosTool::class,
        ManageCsTodoCustomersTool::class,
        LinkTodosToProgramTool::class,
        ManageTodoProgramTool::class,
        ManageCpScriptsTool::class, // khusus web
        MoveScheduleMarksTool::class,
        RecordCsWorkTool::class,
        LinkManualTrackerEntriesTool::class,
        FlagDeadCustomersTool::class,
        ManageBroadcastListsTool::class,
    ];
}
