<?php

namespace App\Mcp\Tools\Write;

use App\Mcp\Support\McpAudit;
use App\Mcp\Support\McpWrite;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\Server\Tool;

/**
 * Dasar tool tulis: hanya tampil dan jalan untuk owner dengan izin mcp:write, mencatat audit,
 * dan meneruskan flag apply (default pratinjau).
 */
abstract class WriteTool extends Tool
{
    abstract protected function toolName(): string;

    abstract protected function run(Request $request, bool $apply): Response;

    public function shouldRegister(): bool
    {
        return McpWrite::allowed();
    }

    public function handle(Request $request): Response
    {
        $started = microtime(true);
        $args = $request->all();
        if ($denied = McpWrite::denied()) {
            McpAudit::record($this->toolName(), $args, $started, null, 'ditolak: bukan owner atau tanpa mcp:write');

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
