# ESP32 Bluetooth ECG Receiver

Modular Python data collection module for the **ESP32 + AD8232** ECG stream (`ESP32_ECG`).

## Verified Device & Protocol
- **Device Name:** `ESP32_ECG` (MAC: `B0:CB:D8:7D:5F:42`)
- **Protocol:** Bluetooth Classic (SPP / RFCOMM) via macOS serial port `/dev/cu.ESP32_ECG`
- **Payload Format:** ASCII integer ADC values terminated by `\r\n` (e.g. `2048\r\n`)
- **Observed Sampling Rate:** ~29–30 Hz

## Setup & Run
```bash
cd Prayas_hackathon-/apps/web/app/minor/ecg_receiver
./.venv/bin/python main.py --auto-record
```

Each recording session is saved as a separate CSV file in `recordings/` with columns:
`Timestamp,Sample Number,Raw ADC Value,Connection Status`

## Wi-Fi Data Collection (`wifi_collector.py`)
Supports HTTP POST, TCP, UDP, or HTTP polling without network scanning:

```bash
# HTTP POST listener (default port 8000)
./.venv/bin/python -u wifi_collector.py --mode http --port 8000

# TCP or UDP stream listener
./.venv/bin/python -u wifi_collector.py --mode tcp --port 8000
./.venv/bin/python -u wifi_collector.py --mode udp --port 8000

# Poll an ESP32 HTTP endpoint
./.venv/bin/python -u wifi_collector.py --mode poll --url http://<ESP32_IP>/ecg
```
