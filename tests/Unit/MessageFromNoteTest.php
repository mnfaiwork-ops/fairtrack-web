<?php

namespace Tests\Unit;

use App\TodoProgram\TodoProgramSupport;
use PHPUnit\Framework\TestCase;

class MessageFromNoteTest extends TestCase
{
    public function test_label_pesan_dan_data_order_dibuang(): void
    {
        $note = 'PESAN 1: Halo Bunda Siti, aku Dwi dari Amura 😊 Gimana kulitnya? || DATA: order 2026-07-31 (133 hr): Amura Day Cream. Beli 6x.';

        $this->assertSame('Halo Bunda Siti, aku Dwi dari Amura 😊 Gimana kulitnya?', TodoProgramSupport::messageFromNote($note, 1));
        $this->assertSame('', TodoProgramSupport::messageFromNote($note, 2));
    }

    public function test_pesan_2_diambil_dari_note_kalau_ada(): void
    {
        $note = "PESAN 1: Halo Kak Rini\n\nPESAN 2: Kak, aku follow up lagi ya\nDATA: order 2026-07-23, beli 2x";

        $this->assertSame('Halo Kak Rini', TodoProgramSupport::messageFromNote($note, 1));
        $this->assertSame('Kak, aku follow up lagi ya', TodoProgramSupport::messageFromNote($note, 2));
    }

    public function test_note_polos_tetap_jadi_pesan_1(): void
    {
        $this->assertSame("Halo Bunda, apa kabar?\nSemoga sehat", TodoProgramSupport::messageFromNote("Halo Bunda, apa kabar?\nSemoga sehat", 1));
        $this->assertSame('', TodoProgramSupport::messageFromNote('Halo Bunda', 2));
        $this->assertSame('', TodoProgramSupport::messageFromNote(null, 1));
        $this->assertSame('', TodoProgramSupport::messageFromNote('DATA: order 2026-07-31', 1));
    }
}
