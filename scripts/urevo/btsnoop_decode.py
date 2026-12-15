import datetime
import struct
import sys

from btsnoop import att_pdu, read_btsnoop

EPOCH = 0x00dcddb30f2f8000  # us from year 0 to unix epoch
ATT = {0x01:"ErrorRsp",0x12:"WriteReq",0x52:"WriteCmd",0x1b:"Notify",0x1d:"Indicate",0x0a:"ReadReq",0x0b:"ReadRsp",0x13:"WriteRsp",0x10:"ReadByGroupReq",0x08:"ReadByTypeReq",0x04:"FindInfoReq"}
datalink, records = read_btsnoop(sys.argv[1])
print("datalink", datalink)
for flags, ts, pkt in records:
    t = datetime.datetime.fromtimestamp((ts-EPOCH)/1e6).strftime("%H:%M:%S.%f")[:-3]
    direction = "RX" if flags & 1 else "TX"
    if not pkt: continue
    ty = pkt[0]
    if ty == 4 and len(pkt) > 3 and pkt[1] == 0x3e:  # LE meta event
        sub = pkt[3]
        if sub in (1, 0x0a):
            st, h = pkt[4], struct.unpack("<H", pkt[5:7])[0]
            addr = "xx:xx:xx:xx:" + ":".join(f"{b:02x}" for b in pkt[9:11][::-1])  # evidence gets committed
            print(t, "LE-CONNECT status", st, "handle", hex(h), "addr", addr)
    elif ty == 4 and pkt[1] == 0x05:  # disconnection complete: status, handle, reason
        h = struct.unpack("<H", pkt[4:6])[0] & 0x0fff; print(t, "DISCONNECT handle", hex(h), "reason", hex(pkt[6]))
    elif att := att_pdu(pkt):
        op = att.pdu[0]
        if op in ATT:
            body = att.pdu[1:]
            hdl = struct.unpack("<H", body[:2])[0] if op in (0x12,0x52,0x1b,0x1d) and len(body)>=2 else None
            val = body[2:] if hdl is not None else body
            print(t, direction, f"conn={att.connection:#x}", ATT[op], f"attr={hdl}" if hdl is not None else "", val.hex(" "), *(["TRUNCATED"] if att.truncated else []))
