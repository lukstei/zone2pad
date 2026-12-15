# /// script
# requires-python = ">=3.11"
# dependencies = ["bleak"]
# ///
"""Pad experiments against the real pad. Usage: uv run scripts/urevo/pad_experiments.py discover|verify|start-check [--name URTM]

discover: list GATT services and characteristics.
verify: handshake, then start, speeds, incline, pause, resume and stop as fff2 frames. The belt moves.
start-check: start from an idle pad, print fff1 bytes 14-16 of the first running frame (00 00 00 = clean start, like the remote), then stop. The belt runs briefly at about 1.0 km/h.
"""
import asyncio, sys, time
from bleak import BleakClient, BleakScanner

U = lambda s: f"0000{s}-0000-1000-8000-00805f9b34fb"
FFF1, FFF2 = U("fff1"), U("fff2")
# payload bytes 2-3 are a pad-side time limit (zeros: none); a short payload left the pad reading stale bytes there (docs/evidence/urevo/PAD_BLE.md)
START = (1, *[0] * 8)
t0 = time.monotonic()
st = {"status": None, "speed": 0, "acks": [], "frame": b""}


def log(*a): print(f"[{time.monotonic()-t0:6.1f}]", *a, flush=True)


def on_fff1(_, d: bytearray):
    b = bytes(d)
    if b[:2] == b"\x02\x51":
        st["status"] = b[2]
        st["speed"] = b[3] / 10 if len(b) >= 19 else 0
        st["frame"] = b
    elif b[:2] == b"\x02\x53":
        log("ack", b.hex(" "))
        st["acks"].append(b[2])


async def until(pred, timeout):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if pred(): return True
        await asyncio.sleep(0.05)
    return False


def frame(op, *payload):
    """`02 53 <op> <payload> <chk> 03`, chk = ((0x53 + op + sum(payload)) & 0xff) ^ 0x5a"""
    chk = ((0x53 + op + sum(payload)) & 255) ^ 0x5a
    return bytes([2, 0x53, op, *payload, chk, 3])


async def find(name):
    log("scanning for", name)
    d = await BleakScanner.find_device_by_filter(lambda d, a: (d.name or "").startswith(name), timeout=15)
    if not d: sys.exit("pad not found (is another client connected?)")
    return d


async def handshake(c):
    await c.start_notify(FFF1, on_fff1)
    await c.write_gatt_char(FFF2, bytes.fromhex("02510b03"), response=True)
    await asyncio.sleep(0.1)
    await c.write_gatt_char(FFF2, bytes.fromhex("0250030903"), response=True)
    await asyncio.sleep(0.3)
    if not await until(lambda: st["status"] is not None, 3):
        sys.exit("pad sends no status frames: close other apps holding it or power-cycle it")


async def send(c, label, op, *payload):
    n = len(st["acks"])
    await c.write_gatt_char(FFF2, frame(op, *payload), response=True)
    ok = await until(lambda: len(st["acks"]) > n, 1.0)
    await asyncio.sleep(1.1)
    log(f"{label}: ack={ok} status={st['status']} belt={st['speed']}")


async def verify(c):
    await send(c, "start", *START)
    await until(lambda: st["status"] == 3, 10)
    for v in (15, 20, 30, 10, 1, 60):
        await send(c, f"speed {v/10}", 2, v, 0)
    await send(c, "speed 1.0 incline 5", 2, 10, 50)
    await send(c, "speed 1.0 incline 0", 2, 10, 0)
    await send(c, "pause", 0x0a)
    await until(lambda: st["status"] == 0x0a, 6)
    await send(c, "resume (the pad sends no ack)", 9)
    await until(lambda: st["status"] == 3, 10)
    await send(c, "stop", 3)
    await until(lambda: st["status"] in (0, 1), 8)


async def start_check(c):
    log("initial status", st["status"])
    if st["status"] != 0: sys.exit("pad must be idle (status 0): end the walk with the remote first")
    await send(c, "start", *START)
    await until(lambda: st["status"] == 3, 10)
    await asyncio.sleep(2)
    log(f"running frame {st['frame'].hex(' ')} bytes 14-16 = {st['frame'][14:17].hex(' ')}")
    await send(c, "stop", 3)
    await until(lambda: st["status"] == 0, 20)


async def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    name = sys.argv[sys.argv.index("--name")+1] if "--name" in sys.argv else "URTM"
    if mode not in ("discover", "verify", "start-check"): sys.exit(__doc__)
    dev = await find(name)
    async with BleakClient(dev) as c:
        log("connected", dev.name)
        if mode == "discover":
            for s in c.services:
                print(s.uuid)
                for ch in s.characteristics: print("   ", ch.uuid, ch.properties)
            return
        try:
            await handshake(c)
            await (verify if mode == "verify" else start_check)(c)
        finally:
            if st["speed"] > 0 or st["status"] in (2, 3):
                log("cleanup stop")
                try: await c.write_gatt_char(FFF2, frame(3), response=True)
                except Exception as e: log("cleanup failed, stop the belt with the remote", e)
                await asyncio.sleep(2)

asyncio.run(main())
