<?php

namespace App\Mcp\Servers;

use App\Mcp\Tools\Read\GetCsMonitorTool;
use App\Mcp\Tools\Read\GetDashboardKpiTool;
use App\Mcp\Tools\Read\GetMomRunrateTool;
use App\Mcp\Tools\Read\GetReturnAlertsTool;
use App\Mcp\Tools\Read\GetRfmCltvSummaryTool;
use App\Mcp\Tools\Read\GetStockSnapshotTool;
use App\Mcp\Tools\Read\GetSyncAndBroadcastStatusTool;
use App\Mcp\Tools\Read\GetUnassignedOrdersTool;
use App\Mcp\Tools\Read\QueryLeadReadonlyTool;
use Laravel\Mcp\Server;
use Laravel\Mcp\Server\Attributes\Instructions;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Attributes\Version;

#[Name('FairTrack Web')]
#[Version('1.0.0')]
#[Instructions(<<<'MARKDOWN'
    FairTrack Web MCP Server (Fase 1 — Read-Only) untuk Owner dan CRM Lead.

    Aturan bisnis FairTrack:
    - Brand: `amura` dan `reglow`.
    - Zona waktu: Asia/Jakarta (WIB).
    - Hari bisnis berakhir pukul 14.00 WIB; order setelah 14.00 masuk hari berikutnya, dan Minggu pindah ke Senin.
    - Order sah: bukan batal dan bukan retur.
    - GMV Finance: order batal bernilai 0, order retur tetap dihitung.
    - Semua tool berjalan baca-saja melalui role PostgreSQL `fairtrack_lead_ro`.
    - Gunakan tool terstruktur terlebih dahulu sebelum memakai `query_lead_readonly`.
MARKDOWN)]
class FairTrackServer extends Server
{
    protected array $tools = [
        GetDashboardKpiTool::class,
        GetCsMonitorTool::class,
        GetRfmCltvSummaryTool::class,
        GetReturnAlertsTool::class,
        GetUnassignedOrdersTool::class,
        GetStockSnapshotTool::class,
        GetMomRunrateTool::class,
        GetSyncAndBroadcastStatusTool::class,
        QueryLeadReadonlyTool::class,
    ];
}
