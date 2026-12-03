<?php

namespace App\Http\Controllers;

use App\Everpro\EverproCsvExporter;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Export CSV Everpro Blast (format persis file Everpro) untuk dibagikan ke tim dari halaman Lead.
 */
class EverproExportController extends Controller
{
    public function exportCsv(Request $request): StreamedResponse
    {
        $data = $request->validate([
            'brand' => ['required', 'in:amura,reglow'],
            'start_date' => ['nullable', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d'],
            'broadcast_name' => ['nullable', 'string', 'max:200'],
            'status' => ['nullable', 'string', 'max:40'],
        ]);

        $rows = EverproCsvExporter::fetchRows($data, useReadOnly: false);

        return EverproCsvExporter::streamCsv(
            $rows,
            $data['brand'],
            $data['start_date'] ?? null,
            $data['end_date'] ?? null,
        );
    }
}
