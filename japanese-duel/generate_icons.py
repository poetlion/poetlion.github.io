# 由賴恩像素資料產生 PWA PNG 圖示（純標準庫，無外部套件）
import struct, zlib, os
PAL={"K":(26,28,44),"M":(176,106,40),"Y":(248,201,76),"N":(122,74,33),"R":(242,139,130),"W":(244,244,244),"B":(36,86,200)}
ROWS=["....KKKKKKKK....","..KKMMMMMMMMKK..",".KMMMMMMMMMMMMK.",".KMMKKYYYYKKMMK.","KMMKYYYYYYYYKMMK","KMMMMKKYYKKMMMMK","KMMKYKKYYKKYKMMK","KMMKYYYYYYYYKMMK","KMMKYYKNNKYYKMMK",".KMKYRRYYRRYKMK.",".KMMKYYKKYYKMMK.","..KMMKYYYYKMMK..","...KKMMMMMMKK...","....KWWWWWWK....","...KWWKBBKWWK...","...KKKKBBKKKK..."]
def png(path,size,pad_ratio):
    pad=int(size*pad_ratio); cell=(size-2*pad)/16
    raw=bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            c=(87,184,122) if y>=int(size*0.82) else (95,192,232)
            gx=int((x-pad)/cell); gy=int((y-pad)/cell)
            if 0<=gx<16 and 0<=gy<16 and ROWS[gy][gx] in PAL:
                c=PAL[ROWS[gy][gx]]
            raw+=bytes(c)
    def chunk(t,d):
        return struct.pack(">I",len(d))+t+d+struct.pack(">I",zlib.crc32(t+d)&0xffffffff)
    data=b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",size,size,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(bytes(raw),9))+chunk(b"IEND",b"")
    open(path,"wb").write(data)
os.makedirs("icons",exist_ok=True)
png("icons/icon-192.png",192,0.08)
png("icons/icon-512.png",512,0.08)
png("icons/icon-maskable-512.png",512,0.16)
png("icons/apple-touch-icon.png",180,0.06)
print("icons generated")
