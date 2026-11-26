<?php

namespace App\Mcp\Support;

use Illuminate\Support\Facades\Log;

/**
 * Pencatat audit setiap pemanggilan tool MCP ke channel 'mcp' (storage/logs/mcp.log).
 */
final class McpAudit
{
    /** @param array<string, mixed> $args */
    public static function record(
        string $tool,
        array $args,
        float $startedAt,
        ?int $rows = null,
        ?string $error = null,
    ): void {
        $isConsole = app()->runningInConsole() && ! app()->runningUnitTests();
        $httpReq = app()->bound('request') ? request() : null;
        $user = $httpReq?->user();
        $token = $httpReq?->attributes?->get('mcp_token');

        $safeArgs = [];
        foreach ($args as $k => $v) {
            if (is_string($v)) {
                $safeArgs[$k] = mb_substr(preg_replace('/\s+/', ' ', $v) ?? $v, 0, 300);
            } elseif (is_array($v)) {
                $safeArgs[$k] = '[array:'.count($v).']';
            } else {
                $safeArgs[$k] = $v;
            }
        }

        $context = [
            'transport' => $isConsole ? 'stdio' : 'http',
            'user' => $user?->username ?? ($isConsole ? 'stdio-local' : 'test'),
            'token_id' => $token?->id,
            'tool' => $tool,
            'args' => $safeArgs,
            'ms' => (int) round((microtime(true) - $startedAt) * 1000),
            'rows' => $rows,
            'error' => $error ? mb_substr($error, 0, 300) : null,
        ];

        // Gagal menulis log (mis. file log harian milik root setelah artisan dijalankan sebagai root)
        // tidak boleh menggagalkan tool; catatan dialihkan ke error_log PHP.
        try {
            Log::channel('mcp')->info('mcp-tool', $context);
        } catch (\Throwable $e) {
            error_log('mcp-audit gagal ditulis: '.$e->getMessage().' '.json_encode($context));
        }
    }
}
