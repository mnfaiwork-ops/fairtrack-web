<?php

namespace App\Kirimdev;

use RuntimeException;

/** Kegagalan HTTP Kirimdev. status 0 = tidak ada jawaban sama sekali. Pesan tidak pernah memuat key. */
class KirimdevException extends RuntimeException
{
    public function __construct(string $message, public readonly int $status, public readonly ?string $errorCode = null)
    {
        parent::__construct($message);
    }
}
