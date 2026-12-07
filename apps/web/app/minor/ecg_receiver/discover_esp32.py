import asyncio
from bleak import BleakScanner, BleakClient


async def main():
    print("Scanning for BLE devices (5 seconds)...")
    devices = await BleakScanner.discover(timeout=5.0, return_adv=True)

    target_device = None
    print(f"\nFound {len(devices)} BLE device(s):")
    for address, (device, adv) in devices.items():
        name = device.name or adv.local_name or "<Unknown>"
        print(f"  - Name: {name!r:25s} | Address: {address} | RSSI: {adv.rssi} dBm | Services: {adv.service_uuids}")
        if "esp32" in name.lower() or "ecg" in name.lower():
            target_device = device

    if not target_device:
        print("\nNo BLE device matching 'esp32' or 'ecg' found during BLE scan.")
        return

    print(f"\nConnecting to {target_device.name!r} ({target_device.address})...")
    async with BleakClient(target_device.address, timeout=15.0) as client:
        print(f"Connected: {client.is_connected}")
        print("\nGATT Services & Characteristics:")
        notify_chars = []
        for service in client.services:
            print(f"  [Service] {service.uuid} ({service.description})")
            for char in service.characteristics:
                props = ", ".join(char.properties)
                print(f"    [Char] {char.uuid} ({char.description}) | Props: [{props}]")
                if "notify" in char.properties or "indicate" in char.properties:
                    notify_chars.append(char.uuid)

        if not notify_chars:
            print("\nNo notify/indicate characteristics found.")
            return

        print(f"\nSubscribing to {notify_chars} for 3 seconds to inspect payload format...")
        received_samples = []

        def make_handler(uuid):
            def handler(_sender, data: bytearray):
                if len(received_samples) < 15:
                    received_samples.append((uuid, bytes(data)))
            return handler

        for uuid in notify_chars:
            await client.start_notify(uuid, make_handler(uuid))

        await asyncio.sleep(3.0)

        for uuid in notify_chars:
            try:
                await client.stop_notify(uuid)
            except Exception:
                pass

        print(f"\nCaptured {len(received_samples)} sample packets (showing up to 15):")
        for i, (uuid, raw) in enumerate(received_samples, 1):
            try:
                text = raw.decode("utf-8", errors="replace")
            except Exception:
                text = "<decode error>"
            print(f"  #{i:02d} [{uuid}] len={len(raw)} hex={raw.hex()} text={text!r}")


if __name__ == "__main__":
    asyncio.run(main())
