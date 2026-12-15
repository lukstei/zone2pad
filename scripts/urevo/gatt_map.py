import struct, sys

from btsnoop import att_pdu, read_btsnoop

def uuid(b): return b[::-1].hex() if len(b)==16 else f"{int.from_bytes(b,'little'):04x}"
_, records = read_btsnoop(sys.argv[1])
for flags, _, pkt in records:
    if not (flags & 1) or not (att := att_pdu(pkt)): continue
    op = att.pdu[0]; b = att.pdu[1:]
    if op not in (0x11, 0x09): continue
    if att.truncated: print("TRUNCATED discovery reply, entries are missing")
    if op == 0x11:  # services
        sz = b[0]
        for i in range(1, len(b)-sz+1, sz):
            s, e = struct.unpack("<HH", b[i:i+4]); print(f"SERVICE {s}-{e} {uuid(b[i+4:i+sz])}")
    elif op == 0x09:  # characteristics (read by type 0x2803)
        sz = b[0]
        if sz < 7: continue  # 0x09 is also used for 0x2802/0x2800 replies (4-byte entries)
        for i in range(1, len(b)-sz+1, sz):
            h = struct.unpack("<H", b[i:i+2])[0]; props = b[i+2]; vh = struct.unpack("<H", b[i+3:i+5])[0]
            print(f"  CHAR decl={h} value_handle={vh} props={props:#x} uuid={uuid(b[i+5:i+sz])}")
