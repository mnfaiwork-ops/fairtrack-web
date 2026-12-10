<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpAudit;
use App\Mcp\Support\McpWrite;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Tool;

/**
 * Dasar tool tulis: hanya tampil dan jalan untuk owner dengan izin mcp:write (tool To Do juga untuk
 * owner/admin dengan mcp:todo), mencatat audit,
 * dan meneruskan flag apply (default pratinjau).
 */
abstract class WriteTool extends Tool
{
    abstract protected function toolName(): string;

    abstract protected function run(Request $request, bool $apply): Response;

    /** null = khusus owner dengan mcp:write; McpWrite::SCOPE_TODO = juga admin dengan mcp:todo. */
    protected function writeScope(): ?string
    {
        return null;
    }

    public function shouldRegister(): bool
    {
        return McpWrite::allowed($this->writeScope());
    }

    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();
        if ($denied = McpWrite::denied($this->writeScope())) {
            McpAudit::record($this->toolName(), $args, $started, null, 'ditolak: izin tulis tidak cukup');

            return $denied;
        }

        try {
            $response = $this->run($request, McpWrite::apply($request->get('apply')));
            McpAudit::record($this->toolName(), $args, $started, null, $response->isError() ? 'validasi gagal' : null);

            return $response;
        } catch (\Throwable $e) {
            McpAudit::record($this->toolName(), $args, $started, null, $e->getMessage());

            return Response::error('Gagal menyimpan: '.$e->getMessage());
        }
    }
}
