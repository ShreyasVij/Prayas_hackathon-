"""Modular transport layer for Bluetooth sensor data acquisition."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import List, Optional
import time

import serial
import serial.tools.list_ports


@dataclass
class DiscoveredPort:
    device: str
    description: str
    hwid: str


class SensorTransport(ABC):
    """Abstract transport interface so acquisition works across protocols/sensors."""

    @abstractmethod
    def discover(self) -> List[DiscoveredPort]:
        """Discover available devices/ports."""

    @abstractmethod
    def connect(self) -> bool:
        """Open connection to target device."""

    @abstractmethod
    def disconnect(self) -> None:
        """Close connection cleanly."""

    @abstractmethod
    def read_chunk(self) -> bytes:
        """Read available raw bytes without blocking indefinitely."""

    @property
    @abstractmethod
    def is_connected(self) -> bool:
        """Return True when transport is connected."""

    @property
    @abstractmethod
    def status(self) -> str:
        """Human-readable connection status string."""


class BluetoothClassicSerialTransport(SensorTransport):
    """Bluetooth Classic (SPP/RFCOMM) transport via macOS serial port (/dev/cu.*)."""

    def __init__(
        self,
        port: Optional[str] = None,
        device_hint: str = "ESP32_ECG",
        baudrate: int = 115200,
        timeout: float = 0.25,
    ) -> None:
        self.port = port
        self.device_hint = device_hint
        self.baudrate = baudrate
        self.timeout = timeout
        self._serial: Optional[serial.Serial] = None
        self._status: str = "disconnected"

    def discover(self) -> List[DiscoveredPort]:
        ports = []
        for p in serial.tools.list_ports.comports():
            ports.append(
                DiscoveredPort(
                    device=p.device,
                    description=p.description or "Unknown",
                    hwid=p.hwid or "",
                )
            )
        return ports

    def resolve_target_port(self) -> Optional[str]:
        if self.port:
            return self.port
        ports = self.discover()
        hint_lower = self.device_hint.lower()
        # Prefer /dev/cu.* on macOS over /dev/tty.*
        cu_matches = [
            p.device for p in ports
            if hint_lower in p.device.lower() and "/dev/cu." in p.device
        ]
        if cu_matches:
            return cu_matches[0]
        any_matches = [p.device for p in ports if hint_lower in p.device.lower()]
        return any_matches[0] if any_matches else None

    def connect(self) -> bool:
        target = self.resolve_target_port()
        if not target:
            self._status = "device_not_found"
            return False

        self._status = "connecting"
        try:
            self._serial = serial.Serial(
                port=target,
                baudrate=self.baudrate,
                timeout=self.timeout,
            )
            self.port = target
            self._status = "connected"
            return True
        except (serial.SerialException, OSError):
            self._serial = None
            self._status = "connection_failed"
            return False

    def disconnect(self) -> None:
        if self._serial is not None:
            try:
                if self._serial.is_open:
                    self._serial.close()
            except Exception:
                pass
            finally:
                self._serial = None
        self._status = "disconnected"

    def read_chunk(self) -> bytes:
        if not self._serial or not self._serial.is_open:
            self._status = "disconnected"
            raise ConnectionError("Serial transport is not connected.")
        try:
            waiting = self._serial.in_waiting
            data = self._serial.read(waiting if waiting > 0 else 1)
            return data
        except (serial.SerialException, OSError) as exc:
            self.disconnect()
            self._status = "reconnecting"
            raise ConnectionError(f"Bluetooth read error: {exc}") from exc

    @property
    def is_connected(self) -> bool:
        return self._serial is not None and self._serial.is_open

    @property
    def status(self) -> str:
        return self._status

    def reconnect_with_backoff(self, max_delay: float = 10.0) -> bool:
        delay = 1.0
        while True:
            self._status = "reconnecting"
            if self.connect():
                return True
            time.sleep(delay)
            delay = min(delay * 1.5, max_delay)
