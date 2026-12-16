import { createServer } from 'node:http';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HarArchive, HarEntry, Json, Selection } from '../packages/compiler/src/index.js';

export const publicMarker='DO_NOT_EXPORT_fictional_4x5J';
export function entry(url: string,response: Json,body?: Json): HarEntry {
  return {request:{url,method:body===undefined ? 'GET':'POST',...(body===undefined ? {} : {postData:{mimeType:'application/json',text:JSON.stringify(body)}})},response:{status:200,content:{mimeType:'application/json',text:JSON.stringify(response)}}};
}
export const har=(entries:HarEntry[]): HarArchive=>({log:{version:'1.2',entries}});
export function invented(origin: string,word: string,id: string,proof: string,magnitude: number) {
  return har([
    {...entry(`${origin}/shelves?phrase=${word}`,{panels:[{serial:id},{serial:'distractor-z'}],count:1}),pageref:'picker'},
    {...entry(`${origin}/profile/${id}`,{proof,recorded_at:'2026-02-17',extra:publicMarker}),pageref:'detail'},
    {...entry(`${origin}/report?verification=${proof}`,{measure:magnitude,ignored:{executive_details:publicMarker}},{serial:id,limit:1}),pageref:'detail'},
  ]);
}
export const selection: Selection={id:'shelf-report',toolName:'shelf_report',outputs:{measurement:{path:['measure']}},reviewConstants:true,readonlyPostEntries:[2],selections:[{targetEntry:1,position:['path',1],sourceEntry:0,sourcePath:['panels',0,'serial'],selectIndex:0,sortRule:'First row in upstream rank.'},{targetEntry:2,position:['body','serial'],sourceEntry:0,sourcePath:['panels',0,'serial'],selectIndex:0,sortRule:'First row in upstream rank.'}]};

export async function loopback(handler: (req:IncomingMessage,res:ServerResponse)=>unknown) {
  const server=createServer((req,res)=>{Promise.resolve().then(()=>handler(req,res)).catch(e=>{res.writeHead(500).end(String(e));});});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  if (!address || typeof address==='string') throw new Error('No loopback address');
  return {origin:`http://127.0.0.1:${address.port}`,close:()=>new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}
export const reply=(res:ServerResponse,body:unknown)=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(body));
export async function readRequest(req:IncomingMessage) {
  const chunks:Buffer[]=[];
  for await(const part of req) chunks.push(Buffer.from(part));
  return JSON.parse(Buffer.concat(chunks).toString());
}
