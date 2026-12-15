"""Run: python3 -B -m unittest discover -s scripts/urevo"""

import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


def acl(att: bytes, *, flags: int = 2, missing: int = 0) -> bytes:
    l2 = struct.pack("<HH", len(att) + missing, 4) + att
    return b"\x02" + struct.pack("<HH", 3 | flags << 12, len(l2)) + l2


def decode(*packets: bytes) -> list[str]:
    log = b"btsnoop\0" + struct.pack(">II", 1, 1002)
    for p in packets:
        log += struct.pack(">IIIIq", len(p), len(p), 1, 0, 0x00DCDDB30F2F8000) + p
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "snoop.log"
        path.write_bytes(log)
        script = Path(__file__).with_name("btsnoop_decode.py")
        run = subprocess.run([sys.executable, "-B", script, path], capture_output=True, text=True, check=True)
    # drop the datalink header and the local-time column
    return [line.split(" ", 1)[1] for line in run.stdout.splitlines()[1:]]


class DecodeTest(unittest.TestCase):
    def test_output(self) -> None:
        lines = decode(
            bytes.fromhex("04050400030016"),
            acl(bytes.fromhex("011203000a")),
            acl(bytes.fromhex("1b1d000251"), missing=3),
            acl(bytes.fromhex("1b1d00aabb"), flags=1),
        )
        self.assertEqual(
            lines,
            [
                "DISCONNECT handle 0x3 reason 0x16",
                "RX conn=0x3 ErrorRsp  12 03 00 0a",
                "RX conn=0x3 Notify attr=29 02 51 TRUNCATED",
            ],
        )


if __name__ == "__main__":
    unittest.main()
