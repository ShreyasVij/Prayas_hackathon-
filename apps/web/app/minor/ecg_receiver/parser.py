"""Streaming ECG payload parser preserving raw ADC readings."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List


@dataclass
class ParseResult:
    values: List[int]
    malformed_lines: List[str]


class ECGLineParser:
    """
    Incremental line-based parser for ESP32 AD8232 stream (`<adc>\\r\\n`).
    Handles incomplete packets across chunks, multiple readings per chunk,
    and malformed lines without discarding valid samples.
    """

    def __init__(self) -> None:
        self._buffer: str = ""
        self.total_malformed: int = 0

    def feed(self, chunk: bytes) -> ParseResult:
        if not chunk:
            return ParseResult(values=[], malformed_lines=[])

        text = chunk.decode("utf-8", errors="replace")
        self._buffer += text

        values: List[int] = []
        malformed: List[str] = []

        while "\n" in self._buffer:
            line, self._buffer = self._buffer.split("\n", 1)
            cleaned = line.strip("\r\t ")
            if not cleaned:
                continue
            try:
                # Preserve exact raw integer ADC value without filtering or scaling
                raw_adc = int(cleaned)
                values.append(raw_adc)
            except ValueError:
                self.total_malformed += 1
                malformed.append(cleaned)

        return ParseResult(values=values, malformed_lines=malformed)

    def reset(self) -> None:
        self._buffer = ""
