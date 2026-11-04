<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/** Template Gabung Pesan dan preset Gabung Gambar. Milik pribadi tiap akun, seperti di desktop. */
class CsToolsController extends Controller
{
    private const FIELDS = ['id', 'name', 'kind', 'content', 'brand', 'created_at', 'updated_at'];

    public function templates(Request $request): JsonResponse
    {
        return response()->json(['rows' => $this->own('message_templates', $request)
            ->orderByRaw('updated_at DESC NULLS LAST')->orderByDesc('created_at')->orderByDesc('id')
            ->get(self::FIELDS)]);
    }

    public function storeTemplate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:200'],
            'kind' => ['required', 'in:bubble,set'],
            'content' => ['required', 'string', 'max:200000'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);

        return response()->json(['id' => DB::table('message_templates')->insertGetId([...$data, 'user_id' => $request->user()->id])], 201);
    }

    public function renameTemplate(Request $request, int $template): JsonResponse
    {
        $data = $request->validate(['name' => ['required', 'string', 'max:200']]);
        abort_unless($this->own('message_templates', $request)->where('id', $template)
            ->update(['name' => trim($data['name']), 'updated_at' => Carbon::now()]), 404);

        return response()->json(['ok' => true]);
    }

    public function destroyTemplate(Request $request, int $template): JsonResponse
    {
        abort_unless($this->own('message_templates', $request)->where('id', $template)->delete(), 404);

        return response()->json(['ok' => true]);
    }

    public function presets(Request $request): JsonResponse
    {
        return response()->json(['rows' => $this->own('image_pdf_presets', $request)
            ->orderByRaw('updated_at DESC NULLS LAST')->orderByDesc('created_at')->orderByDesc('id')
            ->get(['id', 'name', 'brand', 'content', 'created_at', 'updated_at'])]);
    }

    public function storePreset(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:200'],
            'content' => ['required', 'string', 'max:200000'],
            'brand' => ['nullable', 'in:amura,reglow'],
        ]);

        return response()->json(['id' => DB::table('image_pdf_presets')->insertGetId([...$data, 'user_id' => $request->user()->id])], 201);
    }

    public function destroyPreset(Request $request, int $preset): JsonResponse
    {
        abort_unless($this->own('image_pdf_presets', $request)->where('id', $preset)->delete(), 404);

        return response()->json(['ok' => true]);
    }

    private function own(string $table, Request $request)
    {
        return DB::table($table)->where('user_id', $request->user()->id);
    }
}
