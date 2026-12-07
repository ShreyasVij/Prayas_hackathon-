"""Wi-Fi ECG data collector (TCP client, HTTP POST, TCP, UDP, or HTTP poll) saving to CSV."""

from __future__ import annotations

import argparse
import http.server
import json
import queue
import re
import signal
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import List, Optional

from collector import ECGDataCollector
from ml_client import (
    DEFAULT_ML_BASE_URL,
    WINDOW_SIZE,
    predict_ecg,
    push_to_dashboard,
    send_ecg_csv_to_api,
)
from parser import ECGLineParser

_NUM_RE = re.compile(r"-?\d+")

ESP32_TCP_PORT = 3333  # Must match TCP_PORT in the ESP32 firmware


def extract_adc_values(payload: bytes, parser: ECGLineParser) -> List[int]:
    """Extract raw integer ADC values from JSON, CSV, key=val, or newline-delimited text."""
    text = payload.decode("utf-8", errors="replace").strip()
    if not text:
        return []

    # 1. Try JSON payload (single object or list of numbers/objects)
    if text.startswith("{") or text.startswith("["):
        try:
            data = json.loads(text)
            values: List[int] = []
            items = data if isinstance(data, list) else [data]
            for item in items:
                if isinstance(item, (int, float)):
                    values.append(int(item))
                elif isinstance(item, dict):
                    matched = False
                    for key in ("ecg", "ecgRaw", "adc", "raw", "value", "val", "reading", "data", "samples"):
                        if key in item and item[key] is not None:
                            val = item[key]
                            if isinstance(val, list):
                                values.extend(int(v) for v in val)
                            else:
                                values.append(int(val))
                            matched = True
                            break
                    if not matched:
                        # Fallback: take first numeric or list-of-numbers field
                        for val in item.values():
                            if isinstance(val, (int, float)):
                                values.append(int(val))
                                break
                            if isinstance(val, list) and val and isinstance(val[0], (int, float)):
                                values.extend(int(v) for v in val)
                                break
            if values:
                return values
        except (json.JSONDecodeError, TypeError, ValueError):
            pass

    # 2. Fallback to line/comma-delimited integers
    normalized = text.replace(",", "\n").replace(";", "\n") + "\n"
    parsed = parser.feed(normalized.encode("utf-8"))
    if parsed.values:
        return parsed.values

    # 3. Fallback for labeled text like "ECG:2048" or "adc=2048"
    return [int(m) for m in _NUM_RE.findall(text)]


def run_tcp_client(
    host: str,
    port: int,
    sample_queue: "queue.Queue[int]",
    stop_event: threading.Event,
) -> None:
    """Connect to the ESP32's TCP server and read newline-delimited ADC values.

    Reconnects automatically if the ESP32 reboots or Wi-Fi drops.
    """
    parser = ECGLineParser()
    while not stop_event.is_set():
        try:
            conn = socket.create_connection((host, port), timeout=3.0)
        except OSError as exc:
            print(f"[WIFI-TCP] Cannot reach ESP32 at {host}:{port} ({exc}), retrying in 2s...")
            stop_event.wait(2.0)
            continue

        print(f"[WIFI] Connected to ESP32 at {host}:{port}")
        logged_first = False
        with conn:
            conn.settimeout(0.5)
            while not stop_event.is_set():
                try:
                    chunk = conn.recv(1024)
                except socket.timeout:
                    continue
                except OSError:
                    break
                if not chunk:
                    break
                vals = parser.feed(chunk).values
                if not logged_first:
                    print(f"[WIFI-TCP] first chunk={chunk[:120]!r} -> {len(vals)} sample(s)")
                    logged_first = True
                for val in vals:
                    sample_queue.put(val)

        parser.reset()
        if not stop_event.is_set():
            print("[WIFI-TCP] ESP32 disconnected, reconnecting...")
            stop_event.wait(1.0)


def run_http_server(
    host: str,
    port: int,
    sample_queue: "queue.Queue[int]",
    stop_event: threading.Event,
) -> None:
    parser = ECGLineParser()
    req_counter = {"count": 0}

    class ECGHandler(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length) if length > 0 else b""
            vals = extract_adc_values(body, parser)
            req_counter["count"] += 1
            if req_counter["count"] <= 3 or not vals:
                print(f"[WIFI-HTTP] POST {self.path} from {self.client_address[0]} -> {len(vals)} sample(s), raw={body[:120]!r}")
            for val in vals:
                sample_queue.put(val)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"success":true}')

        def do_GET(self) -> None:
            print(f"[WIFI-HTTP] GET {self.path} from {self.client_address[0]}")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"listening"}')

        def log_message(self, format: str, *args) -> None:
            pass

    server = http.server.ThreadingHTTPServer((host, port), ECGHandler)
    server.timeout = 0.5
    print(f"[WIFI] HTTP receiver listening on http://{host}:{port}")
    while not stop_event.is_set():
        server.handle_request()
    server.server_close()


def run_tcp_server(
    host: str,
    port: int,
    sample_queue: "queue.Queue[int]",
    stop_event: threading.Event,
) -> None:
    parser = ECGLineParser()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as srv:
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        srv.bind((host, port))
        srv.listen(4)
        srv.settimeout(0.5)
        print(f"[WIFI] TCP receiver listening on {host}:{port}")

        while not stop_event.is_set():
            try:
                conn, addr = srv.accept()
            except socket.timeout:
                continue
            print(f"[WIFI] TCP client connected: {addr[0]}:{addr[1]}")
            logged_first = False
            with conn:
                conn.settimeout(0.5)
                while not stop_event.is_set():
                    try:
                        chunk = conn.recv(1024)
                        if not chunk:
                            break
                        parsed = parser.feed(chunk)
                        vals = parsed.values
                        if not vals and b"\n" not in chunk:
                            # Handle clients sending single values without trailing newline
                            vals = extract_adc_values(chunk, parser)
                        if not logged_first or not vals:
                            print(f"[WIFI-TCP] chunk={chunk[:120]!r} -> {len(vals)} sample(s)")
                            logged_first = True
                        for val in vals:
                            sample_queue.put(val)
                    except socket.timeout:
                        continue
                    except OSError:
                        break
            parser.reset()


def run_udp_server(
    host: str,
    port: int,
    sample_queue: "queue.Queue[int]",
    stop_event: threading.Event,
) -> None:
    parser = ECGLineParser()
    pkt_count = 0
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind((host, port))
        sock.settimeout(0.5)
        print(f"[WIFI] UDP receiver listening on {host}:{port}")

        while not stop_event.is_set():
            try:
                data, addr = sock.recvfrom(4096)
            except socket.timeout:
                continue
            vals = extract_adc_values(data, parser)
            pkt_count += 1
            if pkt_count <= 3 or not vals:
                print(f"[WIFI-UDP] from {addr[0]}:{addr[1]} raw={data[:120]!r} -> {len(vals)} sample(s)")
            for val in vals:
                sample_queue.put(val)


def run_http_poll(
    url: str,
    interval: float,
    sample_queue: "queue.Queue[int]",
    stop_event: threading.Event,
) -> None:
    parser = ECGLineParser()
    poll_count = 0
    print(f"[WIFI] Polling {url} every {interval:.3f}s")
    while not stop_event.is_set():
        try:
            with urllib.request.urlopen(url, timeout=2.0) as resp:
                body = resp.read()
                vals = extract_adc_values(body, parser)
                poll_count += 1
                if poll_count <= 3 or not vals:
                    print(f"[WIFI-POLL] raw={body[:120]!r} -> {len(vals)} sample(s)")
                for val in vals:
                    sample_queue.put(val)
        except Exception as exc:
            print(f"[WIFI-POLL] Error polling {url}: {exc}")
        stop_event.wait(interval)


def main() -> int:
    arg_parser = argparse.ArgumentParser(description="Wi-Fi ESP32 ECG Data Collector")
    arg_parser.add_argument(
        "--mode",
        choices=("tcp-client", "http", "tcp", "udp", "poll"),
        default="tcp-client",
        help="tcp-client = connect to the ESP32 (default); others listen for the ESP32 to send",
    )
    arg_parser.add_argument(
        "--host",
        default=None,
        help="tcp-client: ESP32 IP address (required). Other modes: bind host (default 0.0.0.0)",
    )
    arg_parser.add_argument(
        "--port",
        type=int,
        default=None,
        help=f"Port (default: {ESP32_TCP_PORT} for tcp-client, 8000 otherwise)",
    )
    arg_parser.add_argument("--url", default=None, help="ESP32 URL for --mode poll")
    arg_parser.add_argument("--interval", type=float, default=0.05, help="Poll interval seconds")
    arg_parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parent / "recordings"),
        help="Directory to store CSV session files",
    )
    arg_parser.add_argument("--duration", type=float, default=0.0, help="Run duration in seconds (0 = until Ctrl+C)")
    arg_parser.add_argument(
        "--send-ml",
        action="store_true",
        help="Segment recorded ECG CSV into 187-sample windows and POST to /predict_ecg on stop",
    )
    arg_parser.add_argument(
        "--stream-ml",
        action="store_true",
        help="Stream each completed 187-sample beat window to /predict_ecg in real time",
    )
    arg_parser.add_argument(
        "--ml-base-url",
        default=DEFAULT_ML_BASE_URL,
        help=f"Base URL for ML API (default: {DEFAULT_ML_BASE_URL})",
    )
    arg_parser.add_argument(
        "--dashboard-url",
        default=None,
        help="Optional Next.js /api/esp32 URL to reflect ML predictions on /minor",
    )
    args = arg_parser.parse_args()

    if args.mode == "tcp-client":
        if not args.host:
            print("Error: --host <ESP32 IP> is required for --mode tcp-client "
                  "(the ESP32 prints it on the serial monitor as WIFI_OK: ...).")
            return 1
        if args.port is None:
            args.port = ESP32_TCP_PORT
    else:
        if args.host is None:
            args.host = "0.0.0.0"
        if args.port is None:
            args.port = 8000

    if args.mode == "poll" and not args.url:
        print("Error: --url is required when --mode poll is selected.")
        return 1

    collector = ECGDataCollector(output_dir=Path(args.out_dir))
    csv_path = collector.recorder.start()
    print(f"[REC] Recording started -> {csv_path}")

    sample_queue: "queue.Queue[int]" = queue.Queue(maxsize=8192)
    stop_event = threading.Event()

    def handle_sig(_signum, _frame) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, handle_sig)
    signal.signal(signal.SIGTERM, handle_sig)

    if args.mode == "tcp-client":
        target = lambda: run_tcp_client(args.host, args.port, sample_queue, stop_event)
    elif args.mode == "http":
        target = lambda: run_http_server(args.host, args.port, sample_queue, stop_event)
    elif args.mode == "tcp":
        target = lambda: run_tcp_server(args.host, args.port, sample_queue, stop_event)
    elif args.mode == "udp":
        target = lambda: run_udp_server(args.host, args.port, sample_queue, stop_event)
    else:
        target = lambda: run_http_poll(args.url, args.interval, sample_queue, stop_event)

    worker = threading.Thread(target=target, daemon=True)
    worker.start()

    start_time = time.monotonic()
    last_print = 0.0
    stream_buf: List[float] = []

    def _submit_stream_window(window: List[float]) -> None:
        try:
            res = predict_ecg([window], base_url=args.ml_base_url)
            print(f"[ML-STREAM] /predict_ecg -> {json.dumps(res)}")
            if args.dashboard_url:
                push_to_dashboard(args.dashboard_url, {"ecgPrediction": res})
        except Exception as exc:
            print(f"[ML-STREAM] Error sending window: {exc}")

    try:
        while not stop_event.is_set():
            if args.duration > 0 and (time.monotonic() - start_time) >= args.duration:
                stop_event.set()
                break

            try:
                raw_adc = sample_queue.get(timeout=0.1)
            except queue.Empty:
                continue

            batch: List[int] = [raw_adc]
            while not sample_queue.empty():
                try:
                    batch.append(sample_queue.get_nowait())
                except queue.Empty:
                    break

            for val in batch:
                record = collector.record_sample(raw_adc=val, connection_status=f"wifi_{args.mode}")
                if args.stream_ml:
                    stream_buf.append(float(val))
                    if len(stream_buf) >= WINDOW_SIZE:
                        win = stream_buf[:WINDOW_SIZE]
                        del stream_buf[:WINDOW_SIZE]
                        threading.Thread(
                            target=_submit_stream_window, args=(win,), daemon=True
                        ).start()

            now = time.monotonic()
            if now - last_print >= 0.2:
                print(
                    f"[{record.timestamp}] #{record.sample_number:<6d} | "
                    f"ADC={record.raw_adc:<4d} | "
                    f"Fs={collector.effective_sampling_rate_hz:5.1f} Hz | "
                    f"SRC=wifi_{args.mode} | REC"
                )
                last_print = now
    finally:
        stop_event.set()
        worker.join(timeout=2.0)
        stopped: Optional[Path] = collector.recorder.stop()
        if stopped is not None:
            print(f"[REC] Recording saved -> {stopped} ({collector.total_samples} total samples)")
            if args.send_ml:
                print(f"[ML] Segmenting {stopped.name} into {WINDOW_SIZE}-sample windows -> {args.ml_base_url}/predict_ecg")
                try:
                    ml_out = send_ecg_csv_to_api(stopped, base_url=args.ml_base_url)
                    print(f"[ML] Response: {json.dumps(ml_out, indent=2)}")
                    if args.dashboard_url:
                        push_to_dashboard(
                            args.dashboard_url,
                            {
                                "ecgPrediction": ml_out.get("response"),
                                "lastRecordingFile": stopped.name,
                            },
                        )
                        print(f"[DASHBOARD] Reflected ML output on {args.dashboard_url}")
                except Exception as exc:
                    print(f"[ML] Failed to send recording to ML API: {exc}")
        print("[SYS] Wi-Fi receiver stopped cleanly.")

    return 0


if __name__ == "__main__":
    sys.exit(main())