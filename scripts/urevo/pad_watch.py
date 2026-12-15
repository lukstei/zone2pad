# /// script
# requires-python = ">=3.11"
# dependencies = ["bleak"]
# ///
"""Read-only pad watcher for the unexplained self-start (docs/evidence/urevo/PAD_BLE.md, "Self-start incidents"). Usage: uv run scripts/urevo/pad_watch.py [--name URTM]

Holds a BLE link to the pad and appends every notification that differs from the previous one on its characteristic, and every connection event, to logs/pad-watch-<date>.log.
A nearby-device scan (name, address, RSSI, services, manufacturer data) is logged at start and when the belt first starts running.
Stdout is a short live state plus a 60 s heartbeat. `say` repeats every 10 s while either holds:
  - the belt is counting down or running (fff1 status 02/03)
  - the pad has been unreachable for 2 minutes
Writes only the two handshake frames the Urevo app and our app send at connect (the pad sends no fff1 status without them). Stop it before a workout: the app and this script would both hold the pad.
"""
import asyncio, subprocess, sys, time
from datetime import datetime
from pathlib import Path
from bleak import BleakClient, BleakScanner

NAME = sys.argv[sys.argv.index("--name") + 1] if "--name" in sys.argv else "URTM"
SAY_EVERY_S = 10
UNREACHABLE_AFTER_S = 120
HEARTBEAT_S = 60
STATUS_NAMES = {0: "idle", 1: "stopped", 2: "countdown", 3: "running", 4: "pausing", 10: "paused"}
RUNNING = (2, 3)
FFF2 = "0000fff2-0000-1000-8000-00805f9b34fb"

LOG_DIR = Path(__file__).resolve().parents[2] / "logs"
LOG_DIR.mkdir(exist_ok=True)
state = {"connected": False, "down_since": time.monotonic(), "status": None, "frames": 0, "last_frame": None}
last_seen: dict[str, bytes] = {}  # per characteristic, so unchanged idle pings stay out of the log
tasks: set[asyncio.Task] = set()


def now() -> str:
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def log(line: str) -> None:
    # reopened per line so the date rolls over and every line is flushed to disk immediately
    with open(LOG_DIR / f"pad-watch-{datetime.now():%Y-%m-%d}.log", "a") as f:
        f.write(f"{now()} {line}\n")


def show(line: str) -> None:
    print(f"{datetime.now():%H:%M:%S} {line}", flush=True)
    log(f"EVENT {line}")


def on_notify(char) -> "callable":
    def handler(_, data: bytearray) -> None:
        b = bytes(data)
        state["frames"] += 1
        state["last_frame"] = time.monotonic()
        if last_seen.get(char.uuid) != b:
            last_seen[char.uuid] = b
            log(f"RX {char.uuid[4:8]} {b.hex(' ')}")
        if b[:2] == b"\x02\x51" and len(b) > 2 and b[2] != state["status"]:
            was_running = state["status"] in RUNNING
            state["status"] = b[2]
            show(f"belt {STATUS_NAMES.get(b[2], f'status {b[2]:02x}')}")
            if b[2] in RUNNING and not was_running:
                task = asyncio.get_running_loop().create_task(scan_snapshot("incident"))
                tasks.add(task)
                task.add_done_callback(tasks.discard)
    return handler


async def scan_snapshot(label: str) -> None:
    found = await BleakScanner.discover(timeout=10, return_adv=True)
    log(f"SCAN {label} {len(found)} devices")
    for device, adv in sorted(found.values(), key=lambda x: -x[1].rssi):
        mfr = {hex(k): v.hex() for k, v in adv.manufacturer_data.items()}
        log(f"SCAN {label} {device.address} rssi={adv.rssi} name={adv.local_name!r} services={adv.service_uuids} mfr={mfr}")


async def watch_once(device) -> None:
    gone = asyncio.Event()
    async with BleakClient(device, disconnected_callback=lambda _: gone.set()) as c:
        for service in c.services:
            for char in service.characteristics:
                if "notify" in char.properties or "indicate" in char.properties:
                    try:
                        await c.start_notify(char, on_notify(char))
                    except Exception as e:
                        log(f"SUBSCRIBE_FAILED {char.uuid} {e!r}")
        for hello in ("02510b03", "0250030903"):
            await c.write_gatt_char(FFF2, bytes.fromhex(hello), response=True)
            await asyncio.sleep(0.2)
        state["connected"] = True
        show(f"connected to {device.name}")
        await gone.wait()


async def connect_loop() -> None:
    backoff = 2
    while True:
        try:
            device = await BleakScanner.find_device_by_filter(lambda d, a: (d.name or "").startswith(NAME), timeout=10)
            if device is None:
                raise RuntimeError("pad not found in scan")
            backoff = 2
            await watch_once(device)
        except Exception as e:
            log(f"CONNECT_ERROR {e!r}")
            print(f"{datetime.now():%H:%M:%S} connect failed: {e}; retry in {backoff}s", flush=True)
        if state["connected"]:
            state["connected"] = False
            state["down_since"] = time.monotonic()
            show("disconnected")
        await asyncio.sleep(backoff)
        backoff = min(backoff * 2, 15)


async def heartbeat_loop() -> None:
    while True:
        await asyncio.sleep(HEARTBEAT_S)
        age = "never" if state["last_frame"] is None else f"{time.monotonic() - state['last_frame']:.0f}s ago"
        link = "connected" if state["connected"] else f"down {time.monotonic() - state['down_since']:.0f}s"
        print(f"{datetime.now():%H:%M:%S} alive: {link}, {state['frames']} frames, last {age}", flush=True)


def alert_text() -> str | None:
    if state["status"] in RUNNING:
        return "Pad is running"
    if not state["connected"] and time.monotonic() - state["down_since"] > UNREACHABLE_AFTER_S:
        return "Pad connection lost"
    return None


async def say_loop() -> None:
    while True:
        text = alert_text()
        if text:
            log(f"SAY {text}")
            await asyncio.to_thread(subprocess.run, ["say", text])
        await asyncio.sleep(SAY_EVERY_S)


async def main() -> None:
    # a scan up front makes macOS show the Bluetooth permission prompt now, not at the first incident
    print(f"scanning for {NAME}* (allow Bluetooth access if macOS asks); log dir {LOG_DIR}", flush=True)
    await scan_snapshot("start")
    await asyncio.gather(connect_loop(), heartbeat_loop(), say_loop())


asyncio.run(main())
