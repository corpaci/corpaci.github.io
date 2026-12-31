'use strict';

function decompress(stream, format = 'gzip') {
  return new Response(stream.pipeThrough(new DecompressionStream(format)));
}

async function localData(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error(path);
  return decompress(response.body);
}

async function findPlaces(query) {
  let key = query.toLowerCase().replaceAll('ß','ss').replaceAll('ς','σ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (key === 'bucuresti') key = 'bucharest';
  const [a,b] = [...key];
  if (!b) return [];
  const bucket = (a.codePointAt(0)*31 + b.codePointAt(0)) % 512;
  const rows = await (await localData('places/'+bucket+'.bin')).text();
  const exact = [], partial = [];
  const prefix = '[' + JSON.stringify(key).slice(0,-1);
  for (const line of rows.split('\n')) {
    if (!line.startsWith(prefix)) continue;
    const [nameKey,...place] = JSON.parse(line);
    if (nameKey === key) exact.push(place);
    else if (partial.length < 6 && nameKey.startsWith(key)) partial.push(place);
    if (exact.length === 6) break;
  }
  return exact.concat(partial);
}

// GHS-POP R2023A publishes tiled GeoTIFFs. Only read the directory and
// requested blocks. Never accept a full-file response from a proxy.
async function byteRange(url, start, end) {
  const response = await fetch(url, {headers:{Range:'bytes='+start+'-'+end}});
  if (response.status !== 206) {
    await response.body?.cancel();
    throw Error('Expected partial population data');
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== end-start+1) throw Error('Incomplete population data');
  return bytes;
}

async function openGrid(base) {
  const url = 'https://jrc-ghsl.s3.amazonaws.com/ghs-pop/r2023a/54009/'+base+
    'm/2020/GHS_POP_E2020_GLOBE_R2023A_54009_'+base+'_V1_0.tif';
  // Read the first IFD (native resolution), including the offsets and lengths.
  const view = new DataView(await byteRange(url, 0, base === 100 ? 3000000 : 24000));
  const short = pos => view.getUint16(pos,true);
  const number = pos => view.getUint32(pos,true);
  const wide = pos => Number(view.getBigUint64(pos,true));
  const big = short(2) === 43;
  const start = big ? wide(8) : number(4);
  const count = big ? wide(start) : short(start);
  const tags = {};
  for (let i=0; i<count; i++) {
    const pos = start + (big ? 8+i*20 : 2+i*12);
    const value = pos + (big ? 12 : 8);
    tags[short(pos)] = big ? wide(value) : number(value);
  }
  if (short(0)!==0x4949 || tags[258]!==64 || tags[259]!==8 || tags[317]!==1 ||
      tags[322]!==512 || tags[323]!==512 || tags[339]!==3) throw Error('Unexpected GHS-POP format');
  const columns = Math.ceil(tags[256]/512), rows = Math.ceil(tags[257]/512);
  const offset = i => big ? wide(tags[324]+8*i) : number(tags[324]+4*i);
  const length = i => number(tags[325]+4*i);
  return {url, columns, rows, offset, length};
}

const directories = new Map();
async function populationTile({n,i,j}) {
  if (n >= 4000) {
    const response = await localData('grid/'+n+'-'+i+'-'+j+'.bin');
    return new Float32Array(await response.arrayBuffer());
  }
  const base = n < 1000 ? 100 : 1000;
  if (!directories.has(base)) {
    directories.set(base, openGrid(base).catch(error => {
      directories.delete(base);
      throw error;
    }));
  }
  const {url,columns,rows,offset,length} = await directories.get(base);
  const k = n/base, size = 512/k;
  const result = new Float32Array(512*512).fill(-1);
  // Adjacent blocks share one HTTP range per row. Sum residents before
  // applying the map's logarithmic palette. Negative samples are no-data.
  async function readRow(y) {
    const first = (j*k+y)*columns+i*k;
    const last = first + Math.min(k,columns-i*k)-1;
    const start = offset(first);
    const bytes = await byteRange(url,start,offset(last)+length(last)-1);
    for (let block=first; block<=last; block++) {
      const compressed = new Uint8Array(bytes,offset(block)-start,length(block));
      const stream = new Blob([compressed]).stream();
      const values = new Float64Array(await decompress(stream,'deflate').arrayBuffer());
      if (values.length !== 512*512) throw Error('Unexpected grid block size');
      for (let v=0; v<512; v++) {
        const row = (y*size+Math.floor(v/k))*512+(block-first)*size;
        for (let u=0; u<512; u++) {
          const value = values[v*512+u];
          if (value < 0) continue;
          const index = row+Math.floor(u/k);
          result[index] = Math.max(0,result[index])+value;
        }
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(k,rows-j*k)},(_,y)=>readRow(y)));
  return result;
}

// Decode and sum large population blocks outside the animation thread.
// Transfer the finished grid without copying its 1 MiB buffer.
let tileWorker;
const tileRequests = new Map();
function requestTile(tile) {
  if (tileWorker === undefined) {
    tileWorker = null;
    try {
      tileWorker = new Worker('tiles.js');
      tileWorker.onmessage = ({data:{url,values}}) => {
        const job = tileRequests.get(url);
        tileRequests.delete(url);
        if (values) job.resolve(values);
        else job.reject(Error(url));
      };
      tileWorker.onerror = () => {
        tileWorker.terminate();
        tileWorker = null;
        for (const {resolve,tile} of tileRequests.values()) resolve(populationTile(tile));
        tileRequests.clear();
      };
    } catch { /* Workers can be disabled by browser settings. */ }
  }
  if (!tileWorker) return populationTile(tile);
  return new Promise((resolve,reject) => {
    tileRequests.set(tile.url,{tile,resolve,reject});
    tileWorker.postMessage(tile);
  });
}
