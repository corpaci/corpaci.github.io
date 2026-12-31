'use strict';
const $=s=>document.querySelector(s), canvas=$('canvas'), ctx=canvas.getContext('2d'),
 W=36082000,H=18000000, tileSize=512, tip=$('#tooltip'), fmt=n=>n.toLocaleString('en-US');
// Below 1 the camera magnifies symbols inside the same 100 m cells.
const MIN_M=1/320;
let width,height,m,x=W/2,y=H/2,fit,frame,anim,visible=[],cursor,level,dpr;
let goal,anchorX,anchorY,lastZoom,flying=false;
const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
const timing={tile:140,layer:160,iris:115};
function progress(elapsed,duration){
 return reduced?.matches?1:smooth(elapsed/duration)
}
const cache=new Map(),pending=new Set(),failed=new Map();
// Coordinates stay in their original blocks. Only the camera transform and
// point opacity vary with zoom, so a dot never expands into a blurry bitmap.
function unpack(buffer){
 const blocks=[];
 for(let pos=0;pos<buffer.byteLength;){
  const [id,count]=new Uint32Array(buffer,pos,2);
  blocks.push({x:id%36*1024000,y:Math.floor(id/36)*1024000,count,
   offset:pos+8,xy:new Uint16Array(buffer,pos+8,count*2)});
  pos+=8+count*4
 }
 return blocks
}
const R=6378137,rad=Math.PI/180,home=()=>project(25,46);
// Keep the camera centre in source-grid metres so the local view needs no
// coordinate conversion. Above neighbourhood scale, use an orthographic globe.
function sphere(M){return smooth(Math.log(M/35)/Math.log(300/35))}
function geo(X,Y){
 const t=Math.asin(clamp((H/2-Y)/(Math.SQRT2*R),-1,1));
 return [Math.asin(clamp((2*t+Math.sin(2*t))/Math.PI,-1,1)),
  Math.PI*(X-W/2)/(2*Math.SQRT2*R*Math.cos(t))]
}
function wrap(l){return Math.atan2(Math.sin(l),Math.cos(l))}
function camera(X=x,Y=y,M=m){
 const [lat,lon]=geo(X,Y),s=Math.sin(lat),c=Math.cos(lat),mix=sphere(M);
 function screen(A,B){
  let dx=A-X,dy=B-Y;
  if(mix){
   const [a,b]=geo(A,B),e=Math.cos(a)*Math.cos(b-lon),n=Math.sin(a);
   if(s*n+c*e<0)return [NaN,NaN];
   dx+=(R*Math.cos(a)*Math.sin(b-lon)-dx)*mix;
   dy+=(R*(s*e-c*n)-dy)*mix
  }
  return [width/2+dx/M,height/2+dy/M]
 }
 function source(u,v){
  if(!mix)return [X+u*M,Y+v*M];
  const i=u*M/R,j=-v*M/R,k=1-i*i-j*j;
  if(k<0)return null;
  const z=Math.sqrt(k);
  let p=project(Math.asin(clamp(j*c+z*s,-1,1))/rad,wrap(lon+Math.atan2(i,z*c-j*s))/rad);
  if(mix<1)p=solve(p,(a,b)=>screen(a,b),u+width/2,v+height/2);
  return p
 }
 return {screen,source,lat,lon,mix}
}
// Invert the small, smooth change of basis near the local grid.
function solve(p,f,u,v){
 for(let i=0;i<5;i++){
  const [a,b]=p,[l,h]=f(a,b),du=u-l,dv=v-h;
  if(Math.abs(du)+Math.abs(dv)<1e-7)break;
  const [l1,h1]=f(a+1,b),[l2,h2]=f(a,b+1);
  const det=(l1-l)*(h2-h)-(h1-h)*(l2-l);
  if(!Number.isFinite(det)||Math.abs(det)<1e-15)break;
  p=[a+(du*(h2-h)-dv*(l2-l))/det,b+(dv*(l1-l)-du*(h1-h))/det]
 }
 return p
}
function moveView(u,v,U,V,M){
 if(!sphere(m)&&!sphere(M))return set(x+u*m-U*M,y+v*m-V*M,M);
 if(m>fit||M>fit){
  const cam=camera(),speed=Math.min(m,fit)/R;
  return set(...project(clamp((cam.lat+(V-v)*speed)/rad,-89.9,89.9),wrap(cam.lon+(u-U)*speed)/rad),M)
 }
 const cam=camera(),p=cam.source(u,v);
 if(!p||Math.hypot(U,V)*M>=R){
  const [a,b]=project(clamp((cam.lat+(V-v)*m/R)/rad,-89.9,89.9),wrap(cam.lon+(u-U)*m/R)/rad);
  return set(a,b,M)
 }
 if(!sphere(M))return set(p[0]-U*M,p[1]-V*M,M);
 let center=[x,y];
 if(sphere(M)===1){
  const [a,b]=geo(...p),i=U*M/R,j=-V*M/R,z=Math.sqrt(Math.max(0,1-i*i-j*j));
  const lat=clamp(Math.asin(clamp(Math.sin(a)/Math.hypot(j,z),-1,1))-Math.atan2(j,z),-89.9*rad,89.9*rad);
  center=project(lat/rad,wrap(b-Math.atan2(i,z*Math.cos(lat)-j*Math.sin(lat)))/rad)
 }else center=solve(center,(A,B)=>camera(A,B,M).screen(...p),U+width/2,V+height/2);
 set(...center,M)
}
const far=R/2.1;
const full=$('#fullscreen');
function fullscreenState(){
 const active=!!(document.fullscreenElement||document.webkitFullscreenElement);
 full.title=active?'Exit fullscreen':'Enter fullscreen';
 full.setAttribute?.('aria-label',full.title);
 full.setAttribute?.('aria-pressed',String(active))
}
full.onclick=async()=>{
 const root=document.documentElement;
 try{
  if(document.fullscreenElement||document.webkitFullscreenElement)
   await (document.exitFullscreen||document.webkitExitFullscreen).call(document);
  else await (root.requestFullscreen||root.webkitRequestFullscreen).call(root)
 }catch{
  full.title='Fullscreen unavailable in this browser'
 }
};
document.addEventListener?.('fullscreenchange',fullscreenState);
document.addEventListener?.('webkitfullscreenchange',fullscreenState);
fullscreenState();
// Both passes use the same spherical transform. Clip the hidden hemisphere
// before shading, and discard samples outside the Mollweide ellipse.
function globeRenderer(){
 const surface=document.createElement('canvas'),gl=surface.getContext('webgl2',{alpha:true,antialias:false});
 if(!gl)return null;
 surface.addEventListener('webglcontextlost',e=>{e.preventDefault();queue()});
 surface.addEventListener('webglcontextrestored',()=>{globe=globeRenderer();queue()});
 const program=gl.createProgram();
 function shader(type,code){
  const sh=gl.createShader(type);
  gl.shaderSource(sh,'#version 300 es\nprecision highp float;\n'+code);
  gl.compileShader(sh);
  if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
  gl.attachShader(program,sh)
 }
 shader(gl.VERTEX_SHADER,`
  layout(location=0) in vec2 point;
  uniform vec4 block,eye,view;
  uniform vec2 style;
  out vec2 uv;
  out float edge,depth;
  void main(){
   uv=point;
   if(style.x==-1.){
    gl_Position=vec4(point*2.-1.,0.,1.);
    edge=depth=1.;
    return;
   }
   vec2 p=block.xy+point*block.zw;
   if(style.x==-2.)uv=p/vec2(36082000.,18041000.);
   float t=clamp((9000000.-p.y)/9020047.848,-.999999,.999999);
   float ct=sqrt(1.-t*t);
   float latSin=clamp((atan(t,ct)+t*ct)*.63661977237,-1.,1.);
   float lon=(p.x-18041000.)*.00000017414501045/ct;
   edge=3.14159265-abs(lon);
   float lc=sqrt(max(0.,1.-latSin*latSin));
   float e=lc*cos(lon-eye.x);
   depth=e*eye.z+latSin*eye.y;
   vec2 d=6378137.*vec2(lc*sin(lon-eye.x),e*eye.y-latSin*eye.z);
   gl_Position=vec4(mix(p-view.xy,d,eye.w)*view.zw,1.-depth,1.);
   gl_PointSize=max(1.,style.x);
   // At subpixel scales retain a stable subset of real points rather than
   // rounding millions of tiny contributions up to the minimum alpha.
   if(style.x>0.&&style.x<1.){
    uint h=(uint(gl_VertexID)+uint(block.x/1024000.+36.*block.y/1024000.)*7919u)*2654435761u;
    if(float(h)/4294967296.>style.x)gl_Position.x=2.;
   }
  }`);
 shader(gl.FRAGMENT_SHADER,`
  uniform sampler2D tex;
  uniform vec2 style;
  in vec2 uv;
  in float edge,depth;
  out vec4 pixel;
  void main(){
   if(style.x==-2.){
    // Filter the same settlement samples across zoom levels.
    float density=texture(tex,uv).r;
    float a=(1.-exp(-density*style.y))*smoothstep(0.,.24,depth);
    if(edge<0.)discard;
    pixel=vec4(vec3(245.,241.,232.)/255.*a,a);
    return;
   }
   if(style.x<0.){
    vec4 base=texelFetch(tex,ivec2(gl_FragCoord.xy),0);
    pixel=base;
    // Mask the soft highlights by the original coverage. Even directly
    // beside a bright cluster, a blank pixel stays exactly blank.
    if(base.a==0.||base.r<=.032)return;
    vec2 stepUV=vec2(style.y)/vec2(textureSize(tex,0));
    float light=0.;
    for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)
     light+=smoothstep(.66,.94,texture(tex,uv+vec2(i,j)*stepUV).r);
    float gain=.20*(light/9.)*smoothstep(.032,.42,base.r);
    pixel=mix(base,vec4(vec3(245.,241.,232.)/255.,1.),gain);
    return;
   }
   if(edge<0.)discard;
   if(style.x>0.){
    float r=length(gl_PointCoord-.5)*style.x;
    float coverage=style.x<=1.?1.:1.-smoothstep(style.x*.24-.45,style.x*.24+.55,r);
    float a=coverage*style.y*smoothstep(0.,.32,depth);
    pixel=vec4(vec3(245.,241.,232.)/255.*a,a);
   }else{
    pixel=vec4(texture(tex,uv).rgb*style.y,style.y);
   }
  }`);
 gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);
 const loc=name=>gl.getUniformLocation(program,name);
 const eye=loc('eye'),view=loc('view'),style=loc('style'),block=loc('block');
 const points=gl.createBuffer(),mesh=gl.createBuffer(),indices=gl.createBuffer();
 const n=128,verts=[],idx=[];
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
  verts.push(i/n,j/n);
  const a=j*(n+1)+i;
  if(i<n&&j<n)idx.push(a,a+1,a+n+1,a+1,a+n+2,a+n+1)
 }
 gl.bindBuffer(gl.ARRAY_BUFFER,mesh);
 gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);
 gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);
 gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW);
 gl.enableVertexAttribArray(0);gl.enable(gl.BLEND);
 gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
 let uploaded;
 const highlights=gl.createTexture();
 let bloomWidth=0,bloomHeight=0;
 function bloom(){
  gl.bindTexture(gl.TEXTURE_2D,highlights);
  if(bloomWidth!==surface.width||bloomHeight!==surface.height){
   bloomWidth=surface.width;bloomHeight=surface.height;
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,bloomWidth,bloomHeight,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
   for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE)
  }
  gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,bloomWidth,bloomHeight);
  gl.disable(gl.BLEND);
  gl.uniform2f(style,-1,1.3*dpr);
  gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_SHORT,0);
  gl.enable(gl.BLEND)
 }
 // At world scale a single screen pixel covers many settlements. Bin
 // once in the original equal-area projection and let the GPU filter it.
 let overview,detailWeight=0,previousPaint=0;
 function drawOverview(weight){
  if(!overview){
   const counts=new Uint8ClampedArray(4096*2048);
   const scale=4096/W, unit=1024000*scale/65535;
   for(const {x,y,xy} of blocks){
    for(let i=0;i<xy.length;i+=2){
     const u=Math.floor(x*scale+xy[i]*unit),v=Math.floor(y*scale+xy[i+1]*unit);
     counts[v*4096+u]+=16
    }
   }
   overview=gl.createTexture();
   gl.bindTexture(gl.TEXTURE_2D,overview);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,4096,2048,0,gl.RED,gl.UNSIGNED_BYTE,counts);
   gl.generateMipmap(gl.TEXTURE_2D);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
   for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE)
  }else gl.bindTexture(gl.TEXTURE_2D,overview);
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh);
  gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  gl.uniform2f(style,-2,weight*3.8);
  for(let i=0;i<2;i++){
   gl.uniform4f(block,i*W/2,0,W/2,H);
   gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_SHORT,0)
  }
 }
 const textures=new Map();
 function tile(img,A,B,w,h,opacity){
  let tex=textures.get(img);
  if(!tex){
   tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
   for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
  }else{textures.delete(img);gl.bindTexture(gl.TEXTURE_2D,tex)}
  textures.set(img,tex);
  if(textures.size>106){
   const key=textures.keys().next().value;gl.deleteTexture(textures.get(key));textures.delete(key)
  }
  gl.uniform4f(block,A,B,w,h);gl.uniform2f(style,0,opacity);
  gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_SHORT,0)
 }
 return function(cam,layers){
  if(gl.isContextLost())return false;
  if(surface.width!==canvas.width||surface.height!==canvas.height){
   surface.width=canvas.width;surface.height=canvas.height;gl.viewport(0,0,surface.width,surface.height)
  }
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform4f(eye,cam.lon,Math.sin(cam.lat),Math.cos(cam.lat),cam.mix);
  gl.uniform4f(view,x,y,2/(width*m),-2/(height*m));
  // Defer millions of individual point draws during rapid scale changes.
  // Restore them gradually when the camera settles at a regional scale.
  const now=performance.now();
  const moving=goal!=null||flying||pointers.size>0;
  const target=moving?0:1;
  const delta=clamp(now-previousPaint,1,32)/160;
  previousPaint=now;
  detailWeight=reduced?.matches?1:moving?0:Math.min(1,detailWeight+delta);
  const regional=1-smooth((m-4200)/3400);
  const overviewWeight=smooth((m-1400)/800)*(1-regional*detailWeight);
  if(m>1400&&regional&&modeMix<1&&detailWeight!==target&&!reduced?.matches)queue();
  if(modeMix<1&&pointData&&overviewWeight>0)drawOverview(overviewWeight);
  if(modeMix<1&&pointData&&overviewWeight<1){
   gl.bindBuffer(gl.ARRAY_BUFFER,points);
   if(uploaded!==pointData){gl.bufferData(gl.ARRAY_BUFFER,pointData,gl.STATIC_DRAW);uploaded=pointData}
   const radius=R/m*dpr;
   const size=radius<75?(radius/75)**2:Math.min(Math.ceil(dpr*2.4),radius/75);
   gl.uniform2f(style,size,(1-overviewWeight)*clamp(.19*(5000/m)**1.42,.018,.67));
   for(const b of blocks){
    if(!inView(b.x,b.y,1024000,cam))continue;
    gl.uniform4f(block,b.x,b.y,1024000,1024000);
    gl.vertexAttribPointer(0,2,gl.UNSIGNED_SHORT,true,0,b.offset);
    gl.drawArrays(gl.POINTS,0,b.count)
   }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  for(const [t,a] of layers){
   const span=t.n*512;
   tile(cache.get(t.url).img,t.i*span,t.j*span,span,span,a)
  }
  if(R/m>12)bloom();
  ctx.drawImage(surface,0,0,width,height);
  return true
 }
}
let globe,pointData,blocks;
function inView(A,B,span,cam){
 const [a,b]=geo(A+span/2,B+span/2);
 const dist=Math.acos(clamp(Math.sin(a)*Math.sin(cam.lat)+Math.cos(a)*Math.cos(cam.lat)*Math.cos(b-cam.lon),-1,1));
 const angle=Math.asin(Math.min(1,Math.hypot(width,height)*m/(2*R)));
 return dist<angle+span/R*(1.6+Math.abs(b)*Math.abs(Math.tan(a)))
}
// Trace the visible footprint in source coordinates, including both sides
// of the date line. Neighbour tiles cover the gaps at the curved horizon.
function globeTiles(n,X,Y,M,yr){
 const span=n*512,cam=camera(X,Y,M),items=new Map();
 const w=Math.min(width/2,R/M),h=Math.min(height/2,R/M);
 function add(u,v){
  const pos=cam.source(u,v);if(!pos)return;
  const [A,B]=pos,i0=Math.floor(A/span),j0=Math.floor(B/span);
  for(let j=Math.max(0,j0-1);j<=j0+1&&j*span<H;j++)
   for(let i=Math.max(0,i0-1);i<=i0+1&&i*span<W;i++){
    const key=j*1024+i,dist=Math.hypot(u,v)+Math.hypot(A-(i+.5)*span,B-(j+.5)*span)/M;
    if(!items.has(key)||items.get(key).dist>dist)items.set(key,{i,j,n,url:urlFor(yr,n,i,j),dist})
   }
 }
 const nx=Math.max(2,Math.ceil(w*M/span*2)),ny=Math.max(2,Math.ceil(h*M/span*2));
 for(let j=-ny;j<=ny;j++)for(let i=-nx;i<=nx;i++)add(w*i/nx,h*j/ny);
 if(Math.hypot(w,h)*M>=R)for(let k=0;k<96;k++){
  const a=k*Math.PI/48,u=.999999*R/M*Math.sin(a),v=.999999*R/M*Math.cos(a);
  if(Math.abs(u)<=w&&Math.abs(v)<=h)add(u,v)
 }
 return [...items.values()].sort((a,b)=>a.dist-b.dist)
}
function softwareGlobe(cam,layers){
 if(!blocks&&!layers.length)return;
 const maps=new Map();
 for(const [t,a] of layers){
  if(!maps.has(t.n))maps.set(t.n,new Map());
  maps.get(t.n).set(t.j*1024+t.i,{data:cache.get(t.url).data,a})
 }
 palette??=makePalette();
 const img=ctx.createImageData(width,height),pixels=new Uint32Array(img.data.buffer);
 const colors=new Uint8Array(palette.buffer);
 pixels.fill(palette[0]);
 if(blocks&&modeMix<1){
  const counts=new Uint32Array(width*height);
  for(const b of blocks){
   if(!inView(b.x,b.y,1024000,cam))continue;
   for(let k=0;k<b.xy.length;k+=2){
    const [u,v]=cam.screen(b.x+b.xy[k]*1024000/65535,b.y+b.xy[k+1]*1024000/65535);
    if(u>=0&&u<width&&v>=0&&v<height)counts[Math.floor(v)*width+Math.floor(u)]++
   }
  }
  const alpha=Math.min(.67,.19*(5000/m)**1.42);
  for(let i=0;i<counts.length;i++)if(counts[i]){
   const a=1-Math.exp(-alpha*counts[i]);
   const light=a+.18*smooth((a-.65)/.3)*(1-a);
   img.data[4*i]=8+237*light;img.data[4*i+1]=10+231*light;img.data[4*i+2]=15+217*light
  }
 }
 if(maps.size)for(let j=0;j<height;j++)for(let i=0;i<width;i++){
  const pos=cam.source(i-width/2,j-height/2);if(!pos)continue;
  const [A,B]=pos,o=(j*width+i)*4;
  for(const [n,map] of maps){
   const u=Math.floor(A/n),v=Math.floor(B/n),item=map.get((v>>9)*1024+(u>>9));
   if(!item)continue;
   const d=clamp(Math.round(item.data[(v&511)*512+(u&511)]*(1000/n)**2),0,50000);
   for(let q=0;q<3;q++)img.data[o+q]+=(colors[d*4+q]-img.data[o+q])*item.a
  }
 }
 const tmp=document.createElement('canvas');tmp.width=width;tmp.height=height;
 tmp.getContext('2d').putImageData(img,0,0);ctx.drawImage(tmp,0,0)
}
// Index polygon edges by latitude. The lookup stays entirely in the browser.
function countryIndex(countries){
 const rows=Array.from({length:1800},()=>[]);
 for(const [name,polys] of countries)for(const rings of polys){
  const bands=new Map();
  for(const ring of rings)for(let k=1;k<ring.length;k++){
   const [x0,y0]=ring[k-1],[x1,y1]=ring[k];
   if(y0===y1)continue;
   const lo=Math.floor((Math.min(y0,y1)+90)*10),hi=Math.floor((Math.max(y0,y1)+90)*10);
   for(let j=lo;j<=hi&&j<1800;j++){
    if(!bands.has(j))bands.set(j,[]);
    bands.get(j).push(x0,y0,x1,y1)
   }
  }
  for(const [j,edges] of bands)rows[j].push({name,edges})
 }
 return (X,Y)=>{
  const t=Math.asin((H/2-Y)/(Math.SQRT2*6378137));
  const lat=180/Math.PI*Math.asin((2*t+Math.sin(2*t))/Math.PI);
  const lon=90*(X-W/2)/(Math.SQRT2*6378137*Math.cos(t));
  if(Math.abs(lon)>180)return '';
  for(const {name,edges:e} of rows[Math.floor((lat+90)*10)]||[]){
   let inside=false;
   for(let k=0;k<e.length;k+=4){
    const y0=e[k+1],y1=e[k+3];
    if((y0>lat)!==(y1>lat)&&lon<e[k]+(lat-y0)*(e[k+2]-e[k])/(y1-y0))inside=!inside
   }
   if(inside)return name
  }
  return ''
 }
}
let countryAt=()=>'';
async function initLayer(url,decode){
 try{
  const res=await fetch(url);if(!res.ok)throw Error(url);
  await decode(res);queue()
 }catch(err){console.warn(err);setTimeout(()=>initLayer(url,decode),5000)}
}

function queue(){if(!frame)frame=requestAnimationFrame(draw)}
function resize(){
 width=innerWidth;height=innerHeight;
 const d=dpr=Math.min(2,devicePixelRatio);
 canvas.width=width*d;canvas.height=height*d;ctx.setTransform(d,0,0,d,0,0);
 const old=fit;fit=R/(.435*Math.min(width,height));
 if(!m){[x,y]=home();m=fit}
 else if(m===old)m=fit;
 queue()
}
function project(lat,lon){
 let a=clamp(lat,-89.999,89.999)*rad,t=a;
 for(let i=0;i<12;i++)t-=(2*t+Math.sin(2*t)-Math.PI*Math.sin(a))/(4*Math.cos(t)**2);
 const r=Math.SQRT2*6378137;
 return [W/2+2*r/Math.PI*lon*Math.PI/180*Math.cos(t),H/2-r*Math.sin(t)]
}
function clamp(n,lo,hi){return Math.max(lo,Math.min(hi,n))}
function set(X,Y,M){
 m=clamp(M,MIN_M,far);
 if(sphere(m)){
  const [a,b]=geo(X,Y);
  [x,y]=project(clamp(a/rad,-89.9,89.9),wrap(b)/rad)
 }else{
  x=clamp(X,0,W);y=clamp(Y,0,H)
 }
 queue()
}
function stopCamera(){
 cancelAnimationFrame(anim);goal=null;flying=false
}
// One revolution spans the entire logarithmic zoom range. Keep the parent
// cell and resident index so reversing the gesture returns to the same eye.
const parents=[];
const revolution=far/MIN_M;
function focusedEye(u,v){
 const X=x+u*m,Y=y+v*m;
 const col=Math.floor(X/100),row=Math.floor(Y/100);
 const t=cache.get(urlFor(year,100,Math.floor(col/512),Math.floor(row/512)));
 const n=Math.round(t?.data[(row%512)*512+col%512]);
 if(!(n>0))return null;
 const {xy,radius}=layouts.get(n)||residentDots(n);
 let best=Infinity,eye;
 for(let k=0;k<xy.length;k+=2){
  const A=col*100+50+xy[k],B=row*100+50+xy[k+1];
  const d=Math.hypot(A-X,B-Y);
  if(d<best&&d<=radius){
   best=d;
   eye={A,B,col,row,n,dx:xy[k],dy:xy[k+1],radius,seed:eyeSeed(col,row,k/2)}
  }
 }
 return eye
}
function loopView(u,v,U,V,z){
 if(z<MIN_M){
  const eye=focusedEye(u,v);
  moveView(u,v,U,V,MIN_M);
  if(!eye){goal=null;return}
  parents.push({...eye,x,y,populationMode});
  populationMode=false;modeMix=0;
  if(goal!=null)goal*=revolution;
  set(...home(),z*revolution)
 }else if(z>far&&parents.length){
  const parent=parents.pop();
  populationMode=parent.populationMode;modeMix=1;
  if(goal!=null)goal/=revolution;
  set(parent.x,parent.y,MIN_M);
  moveView(u,v,U,V,z/revolution)
 }else moveView(u,v,U,V,z)
}
function pupilFrame(){
 const eye=parents[parents.length-1];
 if(!eye||m<=far/14)return null;
 const scale=far/m;
 const centre=1-smooth(Math.log2(scale)/2);
 const dx=(eye.A-eye.x)/MIN_M*centre,dy=(eye.B-eye.y)/MIN_M*centre;
 return {eye,dx,dy,scale,opacity:1-smooth((scale-4)/10)}
}
function drawParent(frame,now){
 const {eye,dx,dy,scale,opacity}=frame;
 const k=scale/MIN_M;
 const u=width/2+dx,v=height/2+dy;
 // Keep the pupil open even while a higher-resolution iris is loading.
 ctx.save();
 ctx.beginPath();ctx.rect(0,0,width,height);
 const opening=eye.radius*k*(anatomy(eye.seed).pupil-.03);
 ctx.moveTo(u+opening,v);ctx.arc(u,v,opening,0,TAU);
 ctx.clip('evenodd');
 drawResidents(eye.n,u-eye.dx*k,v-eye.dy*k,100*k,opacity,eye.col,eye.row,now);
 ctx.restore()
}
// Integrate wheel events once per paint. Do not restart an animation for
// each trackpad event or spend another frame waiting for a separate draw.
function zoom(f,cx=width/2,cy=height/2){
 if(flying)stopCamera();
 if(goal==null)lastZoom=performance.now();
 // On reversal, discard momentum in the old direction.
 if(goal!=null&&(goal-m)*(f-1)<0)goal=m;
 goal=clamp((goal??m)*f,MIN_M/1024,parents.length?far*1024:far);
 anchorX=cx-width/2;anchorY=cy-height/2;
 queue()
}
function advance(t){
 const dt=clamp(t-lastZoom,4,32);lastZoom=t;
 const delta=Math.log(goal/m);
 // Limit the scale change per paint when trackpad events arrive in bursts.
 const step=clamp(delta*(1-Math.exp(-dt/55)),-dt*.009,dt*.009);
 const remaining=reduced?.matches?0:delta-step;
 const done=Math.abs(remaining)<.003;
 const z=done?goal:goal*Math.exp(-remaining);
 loopView(anchorX,anchorY,anchorX,anchorY,z);
 if(done)goal=null
}
function fly(X,Y,M){
 parents.length=0;stopCamera();flying=true;tip.hidden=true;cursor=null;
 const start=performance.now(),a=x,b=y,c=m;
 const peak=Math.max(c,M,Math.min(fit,Math.hypot(X-a,Y-b)/width*1.35));
 const up=Math.log(peak/c),down=Math.log(peak/M),length=up+down;
 const duration=reduced?.matches?1:clamp(240+length*90,300,1350);
 // Fetch the destination before the camera arrives.
 if(M<150)for(const t of [...tiles(1000,X,Y,M,year).slice(0,1),...tiles(100,X,Y,M,year).slice(0,2)])
  if(!cache.has(t.url)&&!pending.has(t.url))load(t);
 function step(t){
  const k=clamp((t-start)/duration,0,1),p=k*k*(3-2*k);
  const z=peak*Math.exp(-Math.abs(p*length-up));
  const q=length<.001?p:clamp((p*length<up?z-c:2*peak-c-z)/(2*peak-c-M),0,1);
  if(sphere(z)){
   const [a0,b0]=geo(a,b),[a1,b1]=geo(X,Y);
   set(...project((a0+(a1-a0)*q)/rad,(b0+wrap(b1-b0)*q)/rad),z)
  }else set(a+(X-a)*q,b+(Y-b)*q,z);
  if(k<1)anim=requestAnimationFrame(step);else {flying=false;set(X,Y,M)}
 }
 anim=requestAnimationFrame(step)
}
// Use the original map endpoints and one density scale for both resolutions.
function color(d){
 const t=clamp(Math.log1p(d)/Math.log1p(50000),0,1);
 return [8+237*t,10+231*t,15+217*t].map(Math.round)
}
// 256 brightness bins suffice for the final 8-bit ivory ramp.
const symbolColor=Array.from({length:256},(_,i)=>'rgb('+color(Math.expm1(i/255*Math.log1p(50000))).join(',')+')');
const symbolRadius=Float32Array.from({length:256},(_,i)=>.13+.30*i/255);
const toneIndex=Uint8Array.from({length:50001},(_,i)=>Math.round(255*Math.log1p(i)/Math.log1p(50000)));
// Precompute exact colours for each whole density, including a fine ramp
// below one person/km². Pack RGBA once rather than writing four channels.
function makePalette(){
 const bytes=new Uint8ClampedArray((50001+256)*4);
 for(let i=0;i<50257;i++){
  const rgb=color(i<=50000?i:(i-50001)/256);
  bytes.set(rgb,i*4);bytes[i*4+3]=255
 }
 return new Uint32Array(bytes.buffer)
}
let palette;
function raster(data,n){
 palette??=makePalette();
 const c=typeof document==='undefined'?new OffscreenCanvas(512,512):document.createElement('canvas');
 c.width=c.height=512;
 const g=c.getContext('2d'),im=g.createImageData(512,512);
 const pixels=new Uint32Array(im.data.buffer),factor=1000000/(n*n);
 for(let i=0;i<data.length;i++){
  const d=data[i]*factor;
  pixels[i]=palette[d<=0?0:d<1?50001+((256*d)|0):d>=50000?50000:(d+.5)|0]
 }
 g.putImageData(im,0,0);return c
}
async function load(t){
 pending.add(t.url);
 try{
  const data=await requestTile(t);
  if(t.n&&data.length!==512*512)throw Error();
  cache.set(t.url,{data,img:raster(data,t.n),born:performance.now()});failed.delete(t.url);
  while(cache.size>105){
   const keep=new Set(visible.map(t=>t.url));
   const oldest=Array.from(cache.keys()).find(key=>!keep.has(key));
   if(!oldest)break;
   cache.delete(oldest)
  }
 }catch{failed.set(t.url,Date.now());setTimeout(queue,10000)}
 finally{
  pending.delete(t.url);
  if(t.n===pyramid(m)||t.n===1000||!modeMix||!cache.has(t.url))queue();
  else if(visible.some(v=>v.url===t.url))queue();
  else pump()
 }
}
// Keep two connections available for local coverage while the remote
// hectare windows load. Drop queued work as soon as the viewport changes.
function pump(){
 let remote=0;
 for(const url of pending)if(isRemote(url))remote++;
 const moving=goal!=null||flying||pointers.size>0;
 for(const t of visible){
  if(pending.size>=6)break;
  if(pending.has(t.url)||cache.has(t.url)||Date.now()-(failed.get(t.url)||0)<9500)continue;
  if(isRemote(t.url)){
   if(remote>=(moving?2:4))continue;
   remote++
  }
  load(t)
 }
}
function isRemote(url){return /^\/grid\/\d{4}\/(?:[124]00|[12]000)\//.test(url)}
// The pyramid contains resident counts, not display colours. Its 100 m,
// 200 m and 400 m levels use the hectare source, the rest use the 1 km source.
const levels=[100,200,400,1000,2000,4000,8000,16000,32000,64000];
const year=2020,mode=$('#mode');
let populationMode=false,modeMix=0,lastFrame=0,lastLabel;
mode.onclick=()=>{
 populationMode=!populationMode;
 if(!populationMode&&m<3500)fly(...home(),fit);
 queue()
};
function urlFor(yr,n,i,j){return '/grid/'+yr+'/'+n+'/'+i+'/'+j}
function tiles(n,X=x,Y=y,M=m,yr=year){
 if(sphere(M))return globeTiles(n,X,Y,M,yr);
 const size=n*tileSize,items=[];
 const l=X-width*M/2,top=Y-height*M/2;
 for(let j=Math.max(0,Math.floor(top/size));j<Math.ceil(Math.min(H,top+height*M)/size);j++)
  for(let i=Math.max(0,Math.floor(l/size));i<Math.ceil(Math.min(W,l+width*M)/size);i++)
   items.push({url:urlFor(yr,n,i,j),i,j,n,dist:Math.hypot((i+.5)*size-X,(j+.5)*size-Y)});
 return items.sort((a,b)=>a.dist-b.dist)
}
function smooth(q){q=clamp(q,0,1);return q*q*(3-2*q)}
// A resting frame always uses one native grid. Choose by physical pixel
// footprint, with a bounded working set on exceptionally large screens.
function pyramid(scale){
 const pixel=scale*Math.max(1/dpr,Math.sqrt(width*height)/2300);
 const index=levels.findLastIndex(n=>n<=pixel*1.32);
 return levels[Math.max(0,index)]
}
function cachedCoverage(yr,n,left,top){
 if(sphere(m))return tiles(n).filter(t=>cache.has(t.url));
 const result=[],span=n*tileSize;
 for(const url of cache.keys()){
  if(!url.startsWith('/grid/'+yr+'/'+n+'/'))continue;
  const [i,j]=url.split('/').slice(-2).map(Number);
  if((i+1)*span<=left||i*span>=left+width*m||
     (j+1)*span<=top||j*span>=top+height*m)continue;
  result.push({i,j,n,url})
 }
 return result
}
let gridChange=0,lastGrid=0,previousGrid=0;
function paint(t,alpha,left,top){
 const item=cache.get(t.url);
 if(!item||alpha<=0)return;
 cache.delete(t.url);cache.set(t.url,item);
 const s=t.n/m,span=s*tileSize;
 const u=t.i*span-left/m,v=t.j*span-top/m;
 const snap=n=>Math.round(n*dpr)/dpr;
 ctx.globalAlpha=alpha;
 // Filter only during reduction, so tiny settlements between screen samples
 // still contribute. Never interpolate an enlarged cell.
 ctx.imageSmoothingEnabled=s*dpr<.96;
 ctx.drawImage(item.img,snap(u),snap(v),snap(u+span)-snap(u),snap(v+span)-snap(v));
 ctx.globalAlpha=1
}
function countText(p){return p>0&&p<1?'<1':fmt(Math.round(p))}
// A golden-angle spiral keeps the inner dots stable as a count grows.
// All positions are relative to the symbol, never geographic coordinates.
function residentDots(population){
 const n=Math.max(0,Math.round(population));
 const xy=new Float32Array(2*n);
 const pitch=39/Math.sqrt(Math.max(320,n));
 const radius=.56*pitch;
 const angle=Math.PI*(3-Math.sqrt(5));
 for(let k=0;k<n;k++){
  const r=n===1?0:pitch*Math.sqrt(k+.5);
  xy[2*k]=r*Math.cos(k*angle);
  xy[2*k+1]=r*Math.sin(k*angle)
 }
 return {xy,radius}
}
const dotImages=new Map();
function dotImage(n){
 if(dotImages.has(n))return dotImages.get(n);
 const sprite=document.createElement('canvas');
 sprite.width=sprite.height=200;
 const g=sprite.getContext('2d'),{xy,radius}=residentDots(n);
 g.fillStyle='#f5f1e8';g.beginPath();
 for(let i=0;i<xy.length;i+=2){
  const u=100+2*xy[i],v=100+2*xy[i+1];
  g.moveTo(u+2*radius,v);g.arc(u,v,2*radius,0,Math.PI*2)
 }
 g.fill();
 if(dotImages.size>=320)dotImages.delete(dotImages.keys().next().value);
 dotImages.set(n,sprite);
 return sprite
}
// Synthetic anatomy. Cell and dot index choose a reproducible drawing, never
// a demographic category. Sample frequencies are not global prevalence data.
function mix32(x){
 x=Math.imul(x^(x>>>16),0x7feb352d);
 x=Math.imul(x^(x>>>15),0x846ca68b);
 return (x^(x>>>16))>>>0
}
function eyeSeed(col,row,slot){
 return mix32(mix32(col)^Math.imul(row,0x9e3779b1)^Math.imul(slot+1,0x85ebca6b))
}
const TAU=Math.PI*2;
function anatomy(seed){
 let state=seed%48;
 const rand=()=>mix32(state=(state+0x9e3779b9)>>>0)/4294967296;
 const range=(a,b)=>a+(b-a)*rand();
 const pupil=range(.215,.414);
 const collar=pupil+range(.118,.214);
 state=seed;
 const grooves=Array.from({length:Math.floor(range(0,5))},(_,j)=>
  [range(.694,.739)+.051*j,range(.006,.018),range(0,TAU),range(.23,.72)]);
 const marks=[];
 function mark(d,angular,radial,amount,rim){
  const a=range(0,TAU);
  marks.push([Math.cos(a),Math.sin(a),d,angular,radial,amount,rim])
 }
 // Radial crypts, pigment freckles, and pale peripheral nodules.
 const crypts=Math.floor(26*rand()**1.5);
 for(let i=0;i<crypts;i++)mark(collar+range(.02,.13),range(.012,.065),range(.034,.12),-.82,.4);
 const spots=rand()<.48?Math.floor(range(1,11)):0;
 for(let i=0;i<spots;i++)mark(range(collar,.89),range(.01,.033),range(.01,.037),-.94,0);
 const nodules=rand()<.25?Math.floor(range(4,18)):0;
 for(let i=0;i<nodules;i++)mark(range(.763,.822),range(.008,.028),range(.009,.025),.72,0);
 return {pupil,collar,grooves,marks,phase:range(0,TAU),rotation:range(0,TAU),
  pigment:range(.35,1.08),core:range(.28,1.38),limbus:range(.038,.148),
  wave:range(.014,.092),rays:Math.floor(range(24,92)),contrast:range(.16,.54),
  fine:Math.floor(range(110,229)),sector:range(-.28,.34),rough:range(.015,.062)}
}
let tissue;
const irisTexture=new Image();
irisTexture.onload=()=>{
 const src=document.createElement('canvas');src.width=src.height=1024;
 const g=src.getContext('2d');g.drawImage(irisTexture,0,0,1024,1024);
 tissue=g.getImageData(0,0,1024,1024).data;startArtist();queue()
};
irisTexture.src='iris.png';

function irisSprite(seed,lod){
 const p=anatomy(seed);
 const side=[96,384,1408][lod],count=[490,5200,44000][lod];
 const sprite=typeof document==='undefined'?new OffscreenCanvas(side,side):document.createElement('canvas');
 sprite.width=sprite.height=side;
 const ink=sprite.getContext('2d'),R=side/2,unit=R/Math.sqrt(count);
 ink.fillStyle='#f5f1e8';
 // Index local features around the pupil to keep the fine layer cheap.
 const buckets=Array.from({length:64},()=>[]);
 for(const mark of p.marks){
  const [cos,sin,d,w]=mark;
  const mid=Math.atan2(sin,cos)*64/TAU;
  const reach=Math.ceil(w*2/d*64/TAU)+1;
  for(let i=Math.floor(mid)-reach;i<=Math.floor(mid)+reach;i++)buckets[(i+64)%64].push(mark)
 }
 ink.beginPath();
 for(let k=0;k<count;k++){
  if(k%512===0){ink.fill();ink.beginPath()}
  const rho=Math.sqrt((k+.5)/count);
  if(rho<p.pupil-.008)continue;
  const a=(k*2.399963229728653)%TAU,u=rho*Math.cos(a),v=rho*Math.sin(a);
  const phase=p.phase;
  const rim=p.pupil+.004*Math.sin(37*a+phase)+.003*Math.cos(21*a);
  if(rho<rim)continue;
  const coll=p.collar+p.rough*(Math.sin(7*a+phase)+.58*Math.sin(16*a)+.24*Math.cos(41*a-phase));
  const dist=rho-coll,inner=dist<0;
  // Warp the source fibres separately inside and outside the collarette.
  const sourceR=inner ? .308+.192*(rho-rim)/(coll-rim):.5+.5*dist/(1-coll);
  const theta=a+p.wave*Math.sin(5*a+phase+rho*6)+.012*Math.cos(23*a+rho*11);
  const sx=Math.floor(1024*(.496+.48*sourceR*Math.cos(theta+p.rotation)));
  const sy=Math.floor(1024*(.5+.48*sourceR*Math.sin(theta+p.rotation)));
  const grain=tissue[(sy*1024+sx)*4+1]/255;
  const radial=.56*Math.sin(theta*p.rays+phase)+.3*Math.sin(theta*p.fine+rho*8)+.14*Math.sin(theta*317-rho*5);
  let value=(.23+.82*grain+p.contrast*radial)*(inner?p.core:p.pigment);
  value*=1+p.sector*Math.cos(3*a+phase);
  value+=.44*Math.exp(-Math.abs(dist)*88)+.29*Math.exp(-(rho-rim)*106);
  for(const [d,w,start,depth] of p.grooves){
   const f=(rho-d-.014*Math.sin(a*3+start)-.009*Math.cos(a*7))/w;
   if(Math.abs(f)<3)value*=1-depth*Math.exp(-f*f)*smooth(.55+.75*Math.cos(2*a+start))
  }
  for(const [c,s,d,w,h,strength,border] of buckets[Math.floor(a*64/TAU)]){
   const across=(u*s-v*c)/w,along=(u*c+v*s-d)/h;
   const q=across*across+along*along;
   if(q<2.6)value+=strength*smooth(1-q)+border*Math.exp(-Math.abs(q-1)*4)
  }
  value*=smooth((1-rho)/p.limbus);
  if(value<.025)continue;
  const radius=unit*(.12+.78*Math.sqrt(Math.min(1,value)));
  ink.moveTo(R+R*u+radius,R+R*v);ink.arc(R+R*u,R+R*v,radius,0,TAU)
 }
 ink.fill();return sprite
}
// Very small irises reuse thumbnails. Larger dots get fully seeded sprites.
// Generate on demand in short batches and keep the previous detail visible.
const irisCache=[new Map(),new Map(),new Map()];
let requests=new Map(),idle=false;
function requestIris(seed,lod){
 const key=lod===0?seed%48:seed;
 const store=irisCache[lod];
 if(store.has(key)){
  const item=store.get(key);store.delete(key);store.set(key,item);return item
 }
 requests.set(lod+'-'+key,{lod,key});
 return null
}
let worker;
function startArtist(){
 if(typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined')return;
 const code=['const TAU=Math.PI*2;let tissue;',clamp,smooth,mix32,anatomy,irisSprite,
  `onmessage=({data})=>{
   if(data.tissue){tissue=data.tissue;return}
   const rendered=data.map(({key,lod})=>({key,lod,img:irisSprite(key,lod).transferToImageBitmap()}));
   postMessage(rendered,rendered.map(r=>r.img))
  }`].join('\n');
 const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
 try{
  worker=new Worker(url);
  worker.onmessage=({data})=>finishIrises(data);
  worker.onerror=()=>{worker.terminate();worker=null;idle=false;queue()};
  worker.postMessage({tissue});
  // Warm the tiny iris thumbnails before the user reaches the first dot.
  idle=true;
  worker.postMessage(Array.from({length:48},(_,key)=>({lod:0,key})))
 }catch{worker=null}
 finally{URL.revokeObjectURL(url)}
}
function finishIrises(images){
 for(const {lod,key,img} of images){
  const store=irisCache[lod];
  if(store.size>=[48,104,14][lod]){
   const first=store.keys().next().value;
   store.get(first).img.close?.();
   store.delete(first)
  }
  store.set(key,{img,born:performance.now()})
 }
 idle=false;queue()
}
function prepareIrises(){
 if(idle||!requests.size)return;
 idle=true;
 const items=[...requests.values()].sort((a,b)=>a.lod-b.lod);
 const batch=items.slice(0,[16,4,1][items[0].lod]).filter(t=>t.lod===items[0].lod);
 if(worker){worker.postMessage(batch);return}
 setTimeout(()=>{
  const {key,lod}=batch[0];
  finishIrises([{key,lod,img:irisSprite(key,lod)}])
 },0)
}

const layouts=new Map();
function drawResidents(n,cx,cy,size,opacity,col,row,now){
 // Small glyphs are cached. Resolve each point independently as it grows.
 if(size<=125){
  ctx.globalAlpha=opacity;
  ctx.drawImage(dotImage(n),cx-size/2,cy-size/2,size,size);
  return
 }
 if(!layouts.has(n)){
  if(layouts.size>=320)layouts.delete(layouts.keys().next().value);
  layouts.set(n,residentDots(n))
 }
 const {xy,radius}=layouts.get(n),scale=size/100,r=radius*scale;
 const detail=tissue?smooth((r-3)/12):0;
 // Bound sprite memory even on a large display.
 const density=Math.max(1,Math.sqrt(width*height/1100000));
 const medium=smooth((r-44*density)/22),fine=smooth((r-154*density)/64);
 ctx.fillStyle='#f5f1e8';
 if(!detail){
  // Batch all the dots of a hectare while the irises are still subpixel.
  ctx.globalAlpha=opacity;ctx.beginPath();
  for(let i=0;i<xy.length;i+=2){
   const u=cx+xy[i]*scale,v=cy+xy[i+1]*scale;
   ctx.moveTo(u+r,v);ctx.arc(u,v,r,0,Math.PI*2)
  }
  ctx.fill();return
 }
 for(let i=0;i<xy.length;i+=2){
  const u=cx+xy[i]*scale,v=cy+xy[i+1]*scale;
  if(u+r<0||u-r>width||v+r<0||v-r>height)continue;
  const seed=eyeSeed(col,row,i/2);
  const low=requestIris(seed,0),mid=medium?requestIris(seed,1):null,hi=fine?requestIris(seed,2):null;
  // Warm only the next iris nearest the zoom anchor, never the entire field.
  if(worker&&goal!=null&&goal<m&&Math.hypot(u-width/2-anchorX,v-height/2-anchorY)<r*1.6){
   if(!mid&&radius/goal>44*density)requestIris(seed,1);
   if(!hi&&radius/goal>154*density)requestIris(seed,2)
  }
  const fade=item=>{
   if(!item)return 0;
   const amount=progress(now-item.born,timing.iris);
   if(amount<1)queue();
   return amount
  };
  const top=fine*fade(hi),middle=medium*fade(mid);
  const reveal=detail*Math.max(fade(low),middle,top);
  if(reveal<1){
   ctx.globalAlpha=opacity*(1-reveal);
   ctx.beginPath();ctx.arc(u,v,r,0,Math.PI*2);ctx.fill()
  }
  if(!reveal)continue;
  ctx.save();ctx.translate(u,v);ctx.rotate(seed/4294967296*TAU);
  const weights=[(1-middle)*(1-top),middle*(1-top),top];
  const layers=[low,mid,hi];
  for(let j=0;j<3;j++){
   if(!layers[j]||!weights[j])continue;
   ctx.globalAlpha=opacity*reveal*weights[j];
   ctx.drawImage(layers[j].img,-r,-r,2*r,2*r)
  }
  ctx.restore()
 }
}

function hectares(list,left,top,now){
 const size=100/m,amount=smooth((size-13)/13);
 if(!amount)return;
 const detail=smooth((size-48)/32);
 ctx.save();ctx.imageSmoothingEnabled=true;
 for(const tile of list){
  const item=cache.get(tile.url);if(!item)continue;
  const u=(tile.i*51200-left)/m,v=(tile.j*51200-top)/m;
  const opacity=amount*progress(now-item.born,timing.tile);
  ctx.fillStyle='#080a0f';ctx.globalAlpha=opacity;
  ctx.fillRect(Math.max(0,u),Math.max(0,v),Math.min(width,u+512*size)-Math.max(0,u),Math.min(height,v+512*size)-Math.max(0,v));
  for(let j=Math.max(0,Math.floor(-v/size));j<Math.min(512,(height-v)/size);j++){
   for(let i=Math.max(0,Math.floor(-u/size));i<Math.min(512,(width-u)/size);i++){
    const p=item.data[j*512+i];if(!(p>0))continue;
    const cx=u+(i+.5)*size,cy=v+(j+.5)*size;
    const tone=toneIndex[Math.min(50000,Math.round(p*100))];
    // The native 100 m samples turn into discrete marks before they
    // become large squares. Their centres remain registered to the source.
    if(detail<1){
     const r=size*symbolRadius[tone];
     ctx.globalAlpha=opacity*(1-detail);
     ctx.fillStyle=symbolColor[tone];
     ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill()
    }
    if(!detail)continue;
    ctx.strokeStyle='#f5f1e8';ctx.lineWidth=.8;
    ctx.globalAlpha=opacity*detail*.3;
    ctx.beginPath();ctx.arc(cx,cy,size*.445,0,Math.PI*2);ctx.stroke();
    const n=Math.round(p);
    if(n)drawResidents(n,cx,cy,size,opacity*detail,tile.i*512+i,tile.j*512+j,now);
   }
  }
 }
 ctx.restore()
}
const allReady=tiles=>tiles.every(t=>cache.has(t.url));
// Geographic overlays share the camera, independent of population tile readiness.
const overlays=new Map();
window.atlasOverlays=Object.freeze({
 add(layer){
  if(!layer.id||!layer.label||!layer.source||!layer.period||!layer.scale||
     typeof layer.draw!=='function'||overlays.has(layer.id))throw Error('Invalid or duplicate overlay');
  const entry={...layer,enabled:false};
  overlays.set(entry.id,entry);
  return {
   show(on=true){entry.enabled=!!on;queue()},
   remove(){
    if(overlays.get(entry.id)===entry)overlays.delete(entry.id);
    if(!overlays.size)$('#overlayKey').textContent='';
    queue()
   }
  }
 }
});
// Withdraw geographic marks as hectare symbols open into individual dots.
function overlayOpacity(){return smooth((R/m-105)/60)*(1-smooth((100/m-13)/13))}
function drawOverlays(left,top){
 const opacity=overlayOpacity(),labels=[];
 if(opacity>0){
  const view=Object.freeze({left,top,width,height,dpr,metresPerPixel:m,project,
   screen:camera().screen,invalidate:queue});
  for(const layer of overlays.values()){
   if(!layer.enabled)continue;
   ctx.save();ctx.beginPath();
   try{
    ctx.globalAlpha=opacity;
    layer.draw(ctx,view);
    labels.push([layer.label,layer.scale,layer.period,layer.source].join(', '))
   }catch(error){
    layer.enabled=false;console.error(layer.id,error)
   }finally{ctx.restore();ctx.beginPath()}
  }
 }
 const key=$('#overlayKey'),text=labels.join('\n');
 if(key.textContent!==text)key.textContent=text
}

function draw(now){
 if(goal!=null)advance(now);
 requests.clear();frame=0;
 if(goal!=null)queue();
 const dt=clamp(now-lastFrame,1,24);lastFrame=now;
 const left=x-width*m/2,top=y-height*m/2;
 const grid=pyramid(m);
 if(grid!==lastGrid){
  previousGrid=lastGrid;lastGrid=grid;gridChange=now
 }
 const r=R/m,distant=r<105;
 const target=(populationMode&&!distant)||m<=2300?1:0;
 const need=(populationMode&&!distant)||m<3100;
 const shown=need||modeMix?tiles(grid):[];
 visible=need?shown.slice():[];
 const complete=allReady(shown);
 // Predict the destination using the same pointer anchor as the camera.
 // Request the centre of that view before the rest of the moving viewport.
 if(flying)visible=visible.filter(t=>t.n>=1000);
 if(goal!=null&&((populationMode&&R/goal>=105)||goal<3100)){
  const dest=pyramid(goal);
  const X=x+anchorX*(m-goal),Y=y+anchorY*(m-goal);
  if(dest!==grid){
   visible=visible.filter(t=>t.n>=1000);
   visible.unshift(...tiles(dest,X,Y,goal,year).slice(0,3))
  }else if(complete){
   const adjacent=levels[levels.indexOf(grid)+(goal<m?-1:1)];
   if(adjacent&&adjacent>=1000)visible.push(...tiles(adjacent,X,Y,goal,year).slice(0,2))
  }
 }
 if(need&&!complete){
  // First request an inexpensive local overview covering the full screen.
  // Never block a finer tile on the completion of a whole layer.
  const parent=levels.find(n=>n>grid&&n>=4000&&n>=m*Math.max(width,height)/1000);
  if(parent)visible.unshift(...tiles(parent,x,y,m,year))
 }
 if(m<=1.5&&!flying){
  const i=Math.floor(x/512000),j=Math.floor(y/512000);
  visible.push({url:urlFor(year,1000,i,j),i,j,n:1000})
 }
 pump();
 const fade=t=>progress(now-cache.get(t.url).born,timing.tile);
 const changing=previousGrid&&now-gridChange<timing.tile;
 const stable=complete&&!changing&&shown.every(t=>fade(t)>=1);
 // Retain already loaded tiles in both directions. Never blend unrelated
 // resolutions after the short fade.
 const fallback=stable?[]:levels.filter(n=>n!==grid&&n<=grid*40&&n>=grid/4)
  .sort((a,b)=>Math.abs(Math.log(b/grid))-Math.abs(Math.log(a/grid)))
  .flatMap(n=>cachedCoverage(year,n,left,top));
 const available=complete||fallback.length||shown.some(t=>cache.has(t.url));
 const aim=available?target:0;
 modeMix=reduced?.matches?aim:clamp(aim,modeMix-dt/timing.layer,modeMix+dt/timing.layer);
 if(modeMix!==aim)queue();
 ctx.fillStyle='#080a0f';ctx.fillRect(0,0,width,height);
 const layers=[];
 const drawTile=(t,a)=>{if(sphere(m))layers.push([t,a]);else paint(t,a,left,top)};
 if(modeMix>0){
  for(const t of fallback)drawTile(t,modeMix);
  const transition=changing&&fallback.length?progress(now-gridChange,timing.tile):1;
  for(const t of shown){
   if(!cache.has(t.url))continue;
   const f=Math.min(fade(t),transition);
   if(f<1)queue();
   if(grid!==100||100/m<26)drawTile(t,modeMix*f)
  }
  if(grid===100)hectares(shown,left,top,now);
 }
 if(sphere(m)&&typeof window.fetch==='function'){
  const cam=camera(),pupil=pupilFrame();
  if(pupil){
   ctx.save();ctx.translate(pupil.dx,pupil.dy);
   ctx.globalAlpha=smooth((pupil.scale-1)/.45)
  }
  if(globe===undefined){
   try{globe=globeRenderer()}catch(error){console.warn(error);globe=null}
  }
  if(!globe||!globe(cam,layers))softwareGlobe(cam,layers);
  if(pupil){ctx.restore();drawParent(pupil,now)}
 }
 if(overlays.size)drawOverlays(left,top);
 level=modeMix<.5?0:grid;
 const missing=need?shown.filter(t=>!cache.has(t.url)):[];
 $('#status').textContent=missing.some(t=>failed.has(t.url))?'Some data unavailable. Retrying':missing.length?'Loading '+year+' population…':!blocks&&!modeMix?'Loading settlements…':'';
 $('#jump').hidden=m<fit*.85||m>fit*1.1;
 mode.hidden=distant;
 $('#plus').disabled=false;$('#minus').disabled=m===far&&!parents.length;
 const modeText=populationMode?'Return to settlements':'Show population';
 if(mode.textContent!==modeText)mode.textContent=modeText;
 const close=level===100&&100/m>64;
 const symbolic=m<1||m>fit*1.1;
 $('#bar').hidden=$('#distance').hidden=symbolic;
 const label=[level,year,close,symbolic,distant].join('/');
 if(lastLabel!==label){
  lastLabel=label;
  $('#phase').textContent=level?'Population '+year:'Settlements 2020';
  $('#key').innerHTML=distant?'A pale blue dot':close?'One dot ≈ one resident':level?'0<span id="gradient"></span>50k+ people / km²':'● &nbsp; Sampled inhabited areas';
  $('#note').textContent=distant?'Scroll in to return':close?(symbolic?'Symbolic view. One iris per dot':'One circle = 1 hectare. Symbolic positions'):level?(level>=1000?level/1000+' km':level+' m')+' cells, log scale. Hover for estimates':'Scroll to zoom. Drag to rotate';
 }
 const k=10**Math.floor(Math.log10(100*m)),d=[5,2,1].find(v=>v*k<=100*m)*k;
 if(!symbolic){
  $('#bar').style.width=d/m+'px';
  const distance=d>=1000?fmt(d/1000)+' km':d+' m';
  if($('#distance').textContent!==distance)$('#distance').textContent=distance
 }
 prepareIrises();
 updateContext();
 inspect()
}
const migration=JSON.parse($('#migration').textContent||'{}');
function migrationText(country,yr){
 const value=migration[country]?.[(yr-1975)/5];
 return value==null?'':('Net migration '+yr+'  '+signed(value))
}
function signed(value){
 return (value>0?'+':value<0?'−':'')+fmt(Math.abs(value))
}
function sampleKm(X,Y,yr){
 const i=Math.floor(X/1000),j=Math.floor(Y/1000);
 return cache.get(urlFor(yr,1000,Math.floor(i/512),Math.floor(j/512)))?.data[(j%512)*512+i%512]
}
function updateContext(){
 const label=$('#context');
 if(level!==100||m>1.5){label.hidden=true;return}
 const name=countryAt(x,y);
 const current=sampleKm(x,y,year);
 const lines=[];
 if(name)lines.push(name);
 if(current>=0)lines.push(fmt(Math.round(current))+' residents in this km²');
 const movement=migrationText(name,year);
 if(movement)lines.push('National '+movement.toLowerCase());
 const text=lines.join('\n');
 label.hidden=!text;
 if(label.textContent!==text)label.textContent=text
}
function inspect(){
 if(!cursor||m<1||R/m<105||goal!=null||flying){tip.hidden=true;return}
 const [u,v]=cursor,pos=camera().source(u-width/2,v-height/2);
 if(!pos){tip.hidden=true;return}
 const [X,Y]=pos;
 const info=[countryAt(X,Y)].filter(Boolean);
 if(level){
  const i=Math.floor(X/level),j=Math.floor(Y/level);
  const t=cache.get(urlFor(year,level,Math.floor(i/512),Math.floor(j/512)));
  const p=t?.data[(j%512)*512+i%512];
  if(p>=0){
   const area=(level/1000)**2;
   info.push('≈ '+countText(p)+' residents per '+(level===100?'hectare':level===1000?'km²':(level<1000?level+' m':level/1000+' km')+' cell'));
   if(level!==1000)info.push(countText(p/area)+' people / km²');
   info.push(year+' estimate');
   const movement=migrationText(info[0],year);
   if(movement&&m>1.5)info.push('National '+movement.toLowerCase())
  }
 }
 if(overlays.size&&overlayOpacity()>0)for(const layer of overlays.values()){
  if(!layer.enabled||!layer.sample)continue;
  try{
   const value=layer.sample(X,Y,m);
   if(value!=null)info.push(layer.label+', '+value+', '+layer.period)
  }catch(error){layer.enabled=false;console.error(layer.id,error);queue()}
 }
 if(!info.length){tip.hidden=true;return}
 const text=info.join('\n');
 if(tip.hidden||tip.textContent!==text){
  tip.textContent=text;tip.hidden=false;
  tip.boxWidth=tip.offsetWidth;tip.boxHeight=tip.offsetHeight
 }
 tip.style.left=clamp(u+15,4,width-tip.boxWidth-8)+'px';tip.style.top=clamp(v+15,4,height-tip.boxHeight-8)+'px'
}
const pointers=new Map();
function gesture(){
 const [[a,b],[c,d]=[a,b]]=[...pointers.values()];
 return [(a+c)/2,(b+d)/2,Math.hypot(a-c,b-d)]
}
canvas.onpointerdown=e=>{
 stopCamera();canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);$('#matches').replaceChildren()
};
canvas.onpointermove=e=>{
 const u=e.clientX,v=e.clientY;
 if(pointers.has(e.pointerId)){
  const [a,b,l]=gesture();pointers.set(e.pointerId,[u,v]);
  const [c,d,r]=gesture(),z=r&&l?clamp(m*l/r,MIN_M/1024,parents.length?far*1024:far):m;
  cursor=null;loopView(a-width/2,b-height/2,c-width/2,d-height/2,z)
 }else{cursor=[u,v];inspect()}
};
canvas.onpointercancel=e=>pointers.delete(e.pointerId);
canvas.onpointerup=e=>{
 pointers.delete(e.pointerId);
 cursor=[e.clientX,e.clientY];inspect()
};
canvas.onpointerleave=e=>{if(e.pointerType==='mouse'){cursor=null;inspect()}};
canvas.onwheel=e=>{
 e.preventDefault();
 const delta=clamp(e.deltaY*(e.ctrlKey?.012:e.deltaMode?.06:.0025),-.7,.7);
 zoom(Math.exp(delta),e.clientX,e.clientY);
 // Limit trackpad momentum after release without truncating scripted zooms.
 goal=clamp(goal,m/4,m*4)
};
canvas.ondblclick=e=>zoom(.4,e.clientX,e.clientY);
$('#plus').onclick=()=>zoom(.5);$('#minus').onclick=()=>zoom(2);
$('#home').onclick=()=>fly(...home(),fit);
$('#jump').onclick=()=>fly(...project(48.2082,16.3738),6);
const input=$('#search input'),matches=$('#matches');
let timer;
input.oninput=()=>{
 clearTimeout(timer);matches.replaceChildren();
 const q=input.value.trim();if(q.length<2)return;
 timer=setTimeout(async()=>{
  let results;
  try { results=await findPlaces(q.toLowerCase()==='wien'?'Vienna':q) }
  catch {
   if(input.value.trim()===q)matches.textContent='Search unavailable. Try again.';
   return
  }
  if(input.value.trim()!==q||document.activeElement!==input)return;
  if(!results.length)matches.textContent='Try another spelling';
  for(const [name,cc,lat,lon] of results.slice(0,6)){
   const btn=document.createElement('button');btn.textContent=name.replace(/\u00b7/g,' ')+', '+cc;
   btn.onclick=()=>{matches.replaceChildren();input.value='';input.blur();fly(...project(lat,lon),8)};
   matches.append(btn)
  }
 },220)
};
window.onkeydown=e=>{
 if(e.key==='Escape'){matches.replaceChildren();input.blur();return}
 if(document.activeElement===input){if(e.key==='Enter')matches.firstElementChild?.click();return}
 if(['+','='].includes(e.key))zoom(.5);
 if(e.key==='-')zoom(2);
 if(e.key==='Home')$('#home').click();
 if(e.key.startsWith('Arrow'))moveView(150*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),150*((e.key==='ArrowDown')-(e.key==='ArrowUp')),0,0,m)
};
window.onresize=resize;resize();
if(typeof window.fetch==='function'){
 initLayer('points.bin',async res=>{pointData=await res.arrayBuffer();blocks=unpack(pointData)});
 initLayer('countries.bin',async res=>{countryAt=countryIndex(await decompress(res.body).json())})
}
