const encoder = new TextEncoder();
const crcTable = Uint32Array.from({length:256},(_,i)=>{
  let c=i;
  for(let j=0;j<8;j++) c=(c>>>1)^((c&1)?0xedb88320:0);
  return c;
});
const crc32 = (data: Uint8Array) => {
  let c=0xffffffff;
  for(const byte of data) c=(c>>>8)^crcTable[(c^byte)&255];
  return (c^0xffffffff)>>>0;
};
export function zipFiles(files: Record<string,string>): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[]=[];
  const central: Uint8Array[]=[];
  let offset=0;
  let directorySize=0;
  for(const key of Object.keys(files).sort()) {
    if(!/^[\w./-]+$/.test(key)||key.split('/').some(s=>!s||s==='..'||s==='.')) throw new Error('Invalid ZIP path');
    const name=encoder.encode(key), data=encoder.encode(files[key]), crc=crc32(data);
    const local=new Uint8Array(30+name.length), l=new DataView(local.buffer);
    l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true); l.setUint16(6,0x800,true); l.setUint16(12,33,true); l.setUint32(14,crc,true); l.setUint32(18,data.length,true); l.setUint32(22,data.length,true); l.setUint16(26,name.length,true); local.set(name,30);
    const dir=new Uint8Array(46+name.length), d=new DataView(dir.buffer);
    d.setUint32(0,0x02014b50,true); d.setUint16(4,20,true); d.setUint16(6,20,true); d.setUint16(8,0x800,true); d.setUint16(14,33,true); d.setUint32(16,crc,true); d.setUint32(20,data.length,true); d.setUint32(24,data.length,true); d.setUint16(28,name.length,true); d.setUint32(42,offset,true); dir.set(name,46);
    chunks.push(local,data); central.push(dir); offset+=local.length+data.length; directorySize+=dir.length;
  }
  const end=new Uint8Array(22), e=new DataView(end.buffer);
  e.setUint32(0,0x06054b50,true); e.setUint16(8,central.length,true); e.setUint16(10,central.length,true); e.setUint32(12,directorySize,true); e.setUint32(16,offset,true);
  const result=new Uint8Array(offset+directorySize+end.length);
  let i=0;
  for(const bytes of [...chunks,...central,end]) {result.set(bytes,i);i+=bytes.length;}
  return result;
}
