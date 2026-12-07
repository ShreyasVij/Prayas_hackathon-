"""Background Bluetooth Classic ECG receiver, terminal monitor, and CSV logger."""

from __future__ import annotations

import argparse
import queue
import signal
import sys
import threading
import time
from pathlib import Path
from typing import Optional

from collector import ECGDataCollector
from parser import ECGLineParser
from transport import BluetoothClassicSerialTransport


def reader_worker(
    transport: BluetoothClassicSerialTransport,
    parser: ECGLineParser,
    sample_queue: "queue.Queue[tuple[int, str]]",
    stop_event: threading.Event,
) -> None:
    """Continuously read bytes from Bluetooth in a background thread."""
    backoff = 1.0
    while not stop_event.is_set():
        if not transport.is_connected:
            print(f"[BT] Connecting to {transport.device_hint} (status={transport.status})...")
            if not transport.connect():
                print(f"[BT] Connection failed ({transport.status}). Retrying in {backoff:.1f}s...")
                stop_event.wait(backoff)
                backoff = min(backoff * 1.5, 10.0)
                continue
            print(f"[BT] Connected to {transport.port}")
            parser.reset()
            backoff = 1.0

        try:
            chunk = transport.read_chunk()
            if chunk:
                parsed = parser.feed(chunk)
                for bad in parsed.malformed_lines:
                    print(f"[WARN] Malformed packet ignored: {bad!r}")
                for val in parsed.values:
                    sample_queue.put((val, transport.status))
        except ConnectionError as exc:
            print(f"[BT] {exc}. Reconnecting...")
            stop_event.wait(0.5)
        except Exception as exc:
            print(f"[ERROR] Unexpected reader error: {exc}")
            stop_event.wait(0.5)

    transport.disconnect()


def main() -> int:
    arg_parser = argparse.ArgumentParser(description="ESP32 Bluetooth Classic ECG Receiver")
    arg_parser.add_argument("--port", default=None, help="Explicit serial port (e.g. /dev/cu.ESP32_ECG)")
    arg_parser.add_argument("--device", default="ESP32_ECG", help="Bluetooth device name hint")
    arg_parser.add_argument("--baud", type=int, default=115200, help="Baud rate (default: 115200)")
    arg_parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parent / "recordings"),
        help="Directory to store CSV session files",
    )
    arg_parser.add_argument(
        "--auto-record",
        action="store_true",
        help="Start CSV recording automatically on launch",
    )
    arg_parser.add_argument(
        "--duration",
        type=float,
        default=0.0,
        help="Optional run duration in seconds (0 = run until Ctrl+C)",
    )
    args = arg_parser.parse_args()

    transport = BluetoothClassicSerialTransport(
        port=args.port,
        device_hint=args.device,
        baudrate=args.baud,
    )

    print("=== Available Serial / Bluetooth Ports ===")
    ports = transport.discover()
    if not ports:
        print("  (No serial ports detected)")
    for p in ports:
        print(f"  - {p.device} | {p.description}")
    print("==========================================")

    parser = ECGLineParser()
    collector = ECGDataCollector(output_dir=Path(args.out_dir))
    sample_queue: "queue.Queue[tuple[int, str]]" = queue.Queue(maxsize=4096)
    stop_event = threading.Event()

    def handle_sig(_signum, _frame):
        stop_event.set()

    signal.signal(signal.SIGINT, handle_sig)
    signal.signal(signal.SIGTERM, handle_sig)

    if args.auto_record:
        csv_path = collector.recorder.start()
        print(f"[REC] Recording started -> {csv_path}")

    worker = threading.Thread(
        target=reader_worker,
        args=(transport, parser, sample_queue, stop_event),
        daemon=True,
    )
    worker.start()

    start_time = time.monotonic()
    last_status_print = 0.0

    try:
        while not stop_event.is_set():
            if args.duration > 0 and (time.monotonic() - start_time) >= args.duration:
                stop_event.set()
                break

            try:
                raw_adc, conn_status = sample_queue.get(timeout=0.1)
            except queue.Empty:
                continue

            record = collector.record_sample(raw_adc=raw_adc, connection_status=conn_status)

            # Drain any backlog immediately so timestamps/ordering stay current without UI lag
            while not sample_queue.empty():
                try:
                    raw_adc, conn_status = sample_queue.get_nowait()
                    record = collector.record_sample(raw_adc=raw_adc, connection_status=conn_status)
                except queue.Empty:
                    break

            now = time.monotonic()
            if now - last_status_print >= 0.2:
                rec_flag = "REC" if collector.recorder.is_recording else "IDLE"
                print(
                    f"[{record.timestamp}] #{record.sample_number:<6d} | "
                    f"ADC={record.raw_adc:<4d} | "
                    f"Fs={collector.effective_sampling_rate_hz:5.1f} Hz | "
                    f"BT={record.connection_status} | {rec_flag}"
                )
                last_status_print = now
    finally:
        stop_event.set()
        worker.join(timeout=2.0)
        stopped: Optional[Path] = collector.recorder.stop()
        if stopped is not None:
            print(f"[REC] Recording saved -> {stopped} ({collector.total_samples} total samples)")
        print("[SYS] Receiver stopped cleanly.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
