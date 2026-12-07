"""ECG data collection, sampling rate monitoring, and CSV session recorder."""

from __future__ import annotations

import csv
import os
from collections import deque
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Deque, Optional, TextIO
import time


@dataclass
class ECGSampleRecord:
    timestamp: str
    sample_number: int
    raw_adc: int
    connection_status: str


class CSVSessionRecorder:
    """Writes each recording session to a separate CSV file."""

    HEADERS = ["Timestamp", "Sample Number", "Raw ADC Value", "Connection Status"]

    def __init__(self, output_dir: Path) -> None:
        self.output_dir = output_dir
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self._file: Optional[TextIO] = None
        self._writer: Optional[csv.writer] = None
        self.current_file: Optional[Path] = None
        self.is_recording: bool = False
        self.recorded_count: int = 0

    def start(self) -> Path:
        if self.is_recording and self.current_file is not None:
            return self.current_file

        session_stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        filepath = self.output_dir / f"ecg_session_{session_stamp}.csv"
        self._file = open(filepath, mode="w", newline="", encoding="utf-8")
        self._writer = csv.writer(self._file)
        self._writer.writerow(self.HEADERS)
        self._file.flush()

        self.current_file = filepath
        self.is_recording = True
        self.recorded_count = 0
        return filepath

    def write_sample(self, record: ECGSampleRecord) -> None:
        if not self.is_recording or self._writer is None or self._file is None:
            return
        self._writer.writerow(
            [
                record.timestamp,
                record.sample_number,
                record.raw_adc,
                record.connection_status,
            ]
        )
        self.recorded_count += 1
        # Flush immediately so data is visible on disk right away
        self._file.flush()

    def stop(self) -> Optional[Path]:
        if not self.is_recording:
            return None
        stopped_path = self.current_file
        if self._file is not None:
            try:
                self._file.flush()
                os.fsync(self._file.fileno())
            except Exception:
                pass
            finally:
                self._file.close()
        self._file = None
        self._writer = None
        self.is_recording = False
        return stopped_path


class ECGDataCollector:
    """Tracks sample numbering, timestamps, effective sampling rate, and CSV recording."""

    def __init__(self, output_dir: Path, rate_window_sec: float = 5.0) -> None:
        self.total_samples: int = 0
        self.rate_window_sec = rate_window_sec
        self._arrival_times: Deque[float] = deque()
        self.recorder = CSVSessionRecorder(output_dir=output_dir)

    def record_sample(self, raw_adc: int, connection_status: str) -> ECGSampleRecord:
        now_wall = datetime.now().astimezone().isoformat(timespec="milliseconds")
        now_mono = time.monotonic()

        self.total_samples += 1
        self._arrival_times.append(now_mono)
        cutoff = now_mono - self.rate_window_sec
        while self._arrival_times and self._arrival_times[0] < cutoff:
            self._arrival_times.popleft()

        record = ECGSampleRecord(
            timestamp=now_wall,
            sample_number=self.total_samples,
            raw_adc=raw_adc,
            connection_status=connection_status,
        )
        self.recorder.write_sample(record)
        return record

    @property
    def effective_sampling_rate_hz(self) -> float:
        if len(self._arrival_times) < 2:
            return 0.0
        span = self._arrival_times[-1] - self._arrival_times[0]
        if span <= 0:
            return 0.0
        return (len(self._arrival_times) - 1) / span
