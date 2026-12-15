"""Reading Android btsnoop (HCI) logs: records and the ATT PDUs inside them."""

import struct
from collections.abc import Iterator
from pathlib import Path
from typing import NamedTuple


class Record(NamedTuple):
    flags: int
    timestamp_us: int
    packet: bytes


class AttPdu(NamedTuple):
    connection: int
    pdu: bytes
    # the L2CAP length promises more bytes than this ACL packet holds; fragments are not reassembled
    truncated: bool


def read_btsnoop(path: str) -> tuple[int, Iterator[Record]]:
    """Returns the datalink type and the records."""
    data = Path(path).read_bytes()
    assert data[:8] == b"btsnoop\0"
    _version, datalink = struct.unpack(">II", data[8:16])

    def records() -> Iterator[Record]:
        off = 16
        while off + 24 <= len(data):
            _orig, incl, flags, _drops, ts = struct.unpack(">IIIIq", data[off : off + 24])
            off += 24
            yield Record(flags, ts, data[off : off + incl])
            off += incl

    return datalink, records()


def att_pdu(packet: bytes) -> AttPdu | None:
    # H4 ACL data: type, handle and flags, ACL length, L2CAP length, channel
    if len(packet) <= 9 or packet[0] != 2:
        return None
    handle_flags = struct.unpack("<H", packet[1:3])[0]
    # a continuation fragment has no L2CAP header
    if handle_flags >> 12 & 3 == 1:
        return None
    length, channel = struct.unpack("<HH", packet[5:9])
    if channel != 4:
        return None
    pdu = packet[9:]
    return AttPdu(handle_flags & 0x0FFF, pdu, len(pdu) < length)
