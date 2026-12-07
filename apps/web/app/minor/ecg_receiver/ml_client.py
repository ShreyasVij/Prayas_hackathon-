"""ML API client for segmenting ESP32 ECG/PPG CSV recordings into 187-sample windows
and sending them to the ECG Arrhythmia and PPG Hemoglobin estimation APIs.
"""

from __future__ import annotations

import argparse
import csv
import json
import ssl
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

WINDOW_SIZE = 187
DEFAULT_ML_BASE_URL = "https://interspatial-florentina-nonsecludedly.ngrok-free.dev"
DEFAULT_DASHBOARD_URL = "http://localhost:3000/api/esp32"


def _build_ssl_context(verify_ssl: bool = True) -> ssl.SSLContext:
    if not verify_ssl:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def _post_json(
    url: str,
    payload: Dict[str, Any],
    timeout: float = 15.0,
    verify_ssl: bool = True,
) -> Dict[str, Any]:
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "ngrok-skip-browser-warning": "true",
    }
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")

    try:
        ctx = _build_ssl_context(verify_ssl=verify_ssl)
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw) if raw else {}
    except urllib.error.URLError as exc:
        # macOS Python often lacks root CAs for urllib unless certifi is installed
        if verify_ssl and isinstance(exc.reason, ssl.SSLCertVerificationError):
            ctx = _build_ssl_context(verify_ssl=False)
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return json.loads(raw) if raw else {}
        raise
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {err_body}") from exc


def segment_windows(
    samples: Sequence[float],
    window_size: int = WINDOW_SIZE,
    step: Optional[int] = None,
) -> List[List[float]]:
    """Segment a continuous 1D signal into windows of exactly `window_size` floats."""
    if window_size <= 0:
        raise ValueError("window_size must be positive")
    stride = step if step and step > 0 else window_size
    if len(samples) < window_size:
        return []

    windows: List[List[float]] = []
    for start in range(0, len(samples) - window_size + 1, stride):
        window = [float(x) for x in samples[start : start + window_size]]
        windows.append(window)
    return windows


def load_ecg_csv(csv_path: Path) -> List[float]:
    """Extract numeric float samples from the 'Raw ADC Value' column of an ECG CSV."""
    values: List[float] = []
    with open(csv_path, mode="r", newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames:
            return values

        preferred_cols = [
            "Raw ADC Value",
            "raw_adc_value",
            "raw_adc",
            "ecg_raw_mv",
            "ecg_filtered_mv",
            "ecg",
        ]
        target_col = next((c for c in preferred_cols if c in reader.fieldnames), None)
        if target_col is None:
            raise ValueError(
                f"Could not find 'Raw ADC Value' column in {csv_path}. "
                f"Available columns: {reader.fieldnames}"
            )

        for row in reader:
            raw_val = row.get(target_col)
            if raw_val is None or raw_val.strip() == "":
                continue
            try:
                values.append(float(raw_val))
            except ValueError:
                continue
    return values


def load_ppg_csv(csv_path: Path) -> Tuple[List[float], List[float]]:
    """Extract paired Red and IR channel float lists from a PPG/telemetry CSV."""
    red_vals: List[float] = []
    ir_vals: List[float] = []

    with open(csv_path, mode="r", newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames:
            return red_vals, ir_vals

        red_candidates = ["red_channel", "red", "Red", "ppg_red_raw", "ppg_red_filtered"]
        ir_candidates = ["ir_channel", "ir", "IR", "ppg_ir_raw", "ppg_ir_filtered"]

        red_col = next((c for c in red_candidates if c in reader.fieldnames), None)
        ir_col = next((c for c in ir_candidates if c in reader.fieldnames), None)
        if red_col is None or ir_col is None:
            raise ValueError(
                f"Could not find paired Red/IR columns in {csv_path}. "
                f"Available columns: {reader.fieldnames}"
            )

        for row in reader:
            r_raw = row.get(red_col)
            i_raw = row.get(ir_col)
            if not r_raw or not i_raw:
                continue
            try:
                red_vals.append(float(r_raw))
                ir_vals.append(float(i_raw))
            except ValueError:
                continue

    return red_vals, ir_vals


def predict_ecg(
    beats: List[List[float]],
    base_url: str = DEFAULT_ML_BASE_URL,
    timeout: float = 15.0,
    verify_ssl: bool = True,
) -> Dict[str, Any]:
    """POST segmented 187-sample ECG beat windows to /predict_ecg."""
    if not beats:
        raise ValueError("No 187-sample ECG beat windows provided.")
    for idx, beat in enumerate(beats):
        if len(beat) != WINDOW_SIZE:
            raise ValueError(f"Beat {idx} has length {len(beat)}; expected {WINDOW_SIZE}.")

    endpoint = f"{base_url.rstrip('/')}/predict_ecg"
    return _post_json(endpoint, {"beats": beats}, timeout=timeout, verify_ssl=verify_ssl)


def predict_hemoglobin(
    red_channel: List[List[float]],
    ir_channel: List[List[float]],
    base_url: str = DEFAULT_ML_BASE_URL,
    timeout: float = 15.0,
    verify_ssl: bool = True,
) -> Dict[str, Any]:
    """POST paired 187-sample Red/IR PPG windows to /predict_hemoglobin."""
    if not red_channel or not ir_channel:
        raise ValueError("Both red_channel and ir_channel windows are required.")
    if len(red_channel) != len(ir_channel):
        raise ValueError("red_channel and ir_channel must have the same number of windows.")
    for idx, (r_win, i_win) in enumerate(zip(red_channel, ir_channel)):
        if len(r_win) != WINDOW_SIZE or len(i_win) != WINDOW_SIZE:
            raise ValueError(
                f"PPG window {idx} has lengths ({len(r_win)}, {len(i_win)}); expected {WINDOW_SIZE}."
            )

    endpoint = f"{base_url.rstrip('/')}/predict_hemoglobin"
    return _post_json(
        endpoint,
        {"red_channel": red_channel, "ir_channel": ir_channel},
        timeout=timeout,
        verify_ssl=verify_ssl,
    )


def send_ecg_csv_to_api(
    csv_path: Path,
    base_url: str = DEFAULT_ML_BASE_URL,
    max_windows: Optional[int] = None,
    verify_ssl: bool = True,
) -> Dict[str, Any]:
    """Load an ECG CSV, segment into 187-sample windows, and call /predict_ecg."""
    samples = load_ecg_csv(csv_path)
    beats = segment_windows(samples, window_size=WINDOW_SIZE)
    if max_windows and max_windows > 0:
        beats = beats[:max_windows]
    if not beats:
        raise ValueError(
            f"File {csv_path} has only {len(samples)} samples; at least {WINDOW_SIZE} are required."
        )
    response = predict_ecg(beats, base_url=base_url, verify_ssl=verify_ssl)
    return {
        "file": str(csv_path),
        "total_samples": len(samples),
        "windows_sent": len(beats),
        "response": response,
    }


def send_ppg_csv_to_api(
    csv_path: Path,
    base_url: str = DEFAULT_ML_BASE_URL,
    max_windows: Optional[int] = None,
    verify_ssl: bool = True,
) -> Dict[str, Any]:
    """Load a PPG CSV, segment Red/IR into 187-sample windows, and call /predict_hemoglobin."""
    red_samples, ir_samples = load_ppg_csv(csv_path)
    red_windows = segment_windows(red_samples, window_size=WINDOW_SIZE)
    ir_windows = segment_windows(ir_samples, window_size=WINDOW_SIZE)
    pair_count = min(len(red_windows), len(ir_windows))
    if max_windows and max_windows > 0:
        pair_count = min(pair_count, max_windows)
    red_windows = red_windows[:pair_count]
    ir_windows = ir_windows[:pair_count]

    if not red_windows:
        raise ValueError(
            f"File {csv_path} has ({len(red_samples)}, {len(ir_samples)}) Red/IR samples; "
            f"at least {WINDOW_SIZE} paired samples are required."
        )
    response = predict_hemoglobin(red_windows, ir_windows, base_url=base_url, verify_ssl=verify_ssl)
    return {
        "file": str(csv_path),
        "total_samples": min(len(red_samples), len(ir_samples)),
        "windows_sent": pair_count,
        "response": response,
    }


def push_to_dashboard(dashboard_url: str, payload: Dict[str, Any], timeout: float = 5.0) -> Dict[str, Any]:
    """Push latest collected telemetry or ML predictions to the Next.js /api/esp32 route."""
    return _post_json(dashboard_url, payload, timeout=timeout, verify_ssl=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Send ESP32 ECG/PPG CSV recordings to ML APIs")
    parser.add_argument("--ecg-csv", type=Path, default=None, help="Path to recorded ECG CSV file")
    parser.add_argument("--ppg-csv", type=Path, default=None, help="Path to recorded PPG CSV file")
    parser.add_argument(
        "--base-url",
        default=DEFAULT_ML_BASE_URL,
        help=f"Base URL for ML APIs (default: {DEFAULT_ML_BASE_URL})",
    )
    parser.add_argument("--max-windows", type=int, default=0, help="Max 187-sample windows to send (0 = all)")
    parser.add_argument("--dashboard-url", default=None, help="Optional Next.js /api/esp32 URL to reflect results")
    parser.add_argument("--insecure", action="store_true", help="Disable SSL certificate verification")
    args = parser.parse_args()

    if not args.ecg_csv and not args.ppg_csv:
        parser.error("Provide at least one of --ecg-csv or --ppg-csv.")

    verify_ssl = not args.insecure
    max_win = args.max_windows if args.max_windows > 0 else None
    dashboard_payload: Dict[str, Any] = {}

    if args.ecg_csv:
        print(f"[ML-ECG] Processing {args.ecg_csv} -> {args.base_url}/predict_ecg")
        try:
            ecg_out = send_ecg_csv_to_api(
                args.ecg_csv, base_url=args.base_url, max_windows=max_win, verify_ssl=verify_ssl
            )
            print(json.dumps(ecg_out, indent=2))
            dashboard_payload["ecgPrediction"] = ecg_out["response"]
            dashboard_payload["lastRecordingFile"] = args.ecg_csv.name
        except Exception as exc:
            print(f"[ML-ECG] Error: {exc}", file=sys.stderr)

    if args.ppg_csv:
        print(f"[ML-PPG] Processing {args.ppg_csv} -> {args.base_url}/predict_hemoglobin")
        try:
            ppg_out = send_ppg_csv_to_api(
                args.ppg_csv, base_url=args.base_url, max_windows=max_win, verify_ssl=verify_ssl
            )
            print(json.dumps(ppg_out, indent=2))
            dashboard_payload["ppgPrediction"] = ppg_out["response"]
            preds = ppg_out["response"].get("predictions") if isinstance(ppg_out["response"], dict) else None
            if isinstance(preds, list) and preds and isinstance(preds[0], dict):
                hb = preds[0].get("hemoglobin_g_dL")
                if hb is not None:
                    dashboard_payload["thb"] = hb
        except Exception as exc:
            print(f"[ML-PPG] Error: {exc}", file=sys.stderr)

    if args.dashboard_url and dashboard_payload:
        try:
            res = push_to_dashboard(args.dashboard_url, dashboard_payload)
            print(f"[DASHBOARD] Updated {args.dashboard_url}: {res.get('message', 'OK')}")
        except Exception as exc:
            print(f"[DASHBOARD] Error: {exc}", file=sys.stderr)

    return 0


if __name__ == "__main__":
    sys.exit(main())
