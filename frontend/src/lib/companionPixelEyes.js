// Pixel-art eye rig derived from original raster pixels. No new face drawing.
// If calibration fails, leave the approved head untouched.
const boxes={
  boy:[[325,445,250,250],[660,445,250,250]],
  girl:[[355,482,220,220],[655,482,220,220]]
};
function flood(width,height,allowed,seeds){
  const seen=new Uint8Array(width*height),queue=new Int32Array(width*height);
  let read=0,write=0;
  function add(i){if(i>=0&&i<seen.length&&!seen[i]&&allowed(i)){seen[i]=1;queue[write++]=i;}}
  for(const i of seeds)add(i);
  while(read<write){const i=queue[read++],x=i%width;if(x>0)add(i-1);if(x<width-1)add(i+1);add(i-width);add(i+width);}
  return seen;
}
export function analyzeEye(pixels,width,height){
  const n=width*height,white=new Uint8Array(n),edge=[];
  for(let i=0;i<n;i++){
    const j=i*4,r=pixels[j],g=pixels[j+1],b=pixels[j+2];
    white[i]=pixels[j+3]>200&&Math.min(r,g,b)>165&&Math.max(r,g,b)-Math.min(r,g,b)<45?1:0;
    if(i%width===0||i%width===width-1||i<width||i>=n-width)edge.push(i);
  }
  const outside=flood(width,height,i=>!white[i],edge);
  const mask=new Uint8Array(n),seeds=[];
  let area=0,whiteCount=0,darkR=0,darkG=0,darkB=0,darkCount=0,wr=0,wg=0,wb=0;
  for(let i=0;i<n;i++){
    const j=i*4;
    if(!outside[i]){
      mask[i]=1;area++;
      if(white[i]&&(outside[i-1]||outside[i+1]||outside[i-width]||outside[i+width]))seeds.push(i);
    }else if(pixels[j+3]>200&&Math.max(pixels[j],pixels[j+1],pixels[j+2])<65){darkR+=pixels[j];darkG+=pixels[j+1];darkB+=pixels[j+2];darkCount++;}
  }
  const sclera=flood(width,height,i=>Boolean(mask[i]&&white[i]),seeds);
  let pupilCount=0;
  for(let i=0;i<n;i++)if(mask[i]){
    if(sclera[i]){const j=i*4;whiteCount++;wr+=pixels[j];wg+=pixels[j+1];wb+=pixels[j+2];}else pupilCount++;
  }
  if(area<n*.2||area>n*.85||whiteCount<area*.3||pupilCount<area*.08||pupilCount>area*.55||darkCount<100)return null;
  const base=new Uint8ClampedArray(n*4),pupil=new Uint8ClampedArray(n*4),closed=new Uint8ClampedArray(n*4);
  const dark=[darkR/darkCount,darkG/darkCount,darkB/darkCount],light=[wr/whiteCount,wg/whiteCount,wb/whiteCount];
  for(let i=0;i<n;i++)if(mask[i]){
    const j=i*4;closed.set([...dark,255],j);
    if(sclera[i])base.set(pixels.subarray(j,j+4),j);
    else{base.set([...light,255],j);pupil.set(pixels.subarray(j,j+4),j);}
  }
  return {base,pupil,closed};
}
function surface(width,height){const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;return canvas;}
function put(canvas,bytes){const ctx=canvas.getContext("2d");const img=ctx.createImageData(canvas.width,canvas.height);img.data.set(bytes);ctx.putImageData(img,0,0);}
export function createPixelEyes(image,character){
  // Approved assets are 1254×1254; boxes are calibrated in a 1280 reference view; source-calibrated masks must never be guessed for other files.
  if(image.width!==1254||image.height!==1254)return null;
  const eyes=[];
  try{
    for(const box of boxes[character==="girl"?"girl":"boy"]){
      const [x,y,w,h]=box.map(value=>Math.round(value*1254/1280));
      const source=surface(w,h),ctx=source.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(image,x,y,w,h,0,0,w,h);
      const layers=analyzeEye(ctx.getImageData(0,0,w,h).data,w,h);
      source.width=1;source.height=1;
      if(!layers)throw Error("Eye calibration failed");
      const base=surface(w,h),pupil=surface(w,h),closed=surface(w,h),composite=surface(w,h);
      put(base,layers.base);put(pupil,layers.pupil);put(closed,layers.closed);
      eyes.push({x,y,w,h,base,pupil,closed,composite});
    }
    return {
      draw(ctx,pivot,pose){
        const open=Math.max(.04,Math.min(1,pose.eyeOpen));
        const gx=Math.round(Math.max(-10,Math.min(10,pose.gazeX))),gy=Math.round(Math.max(-8,Math.min(8,pose.gazeY)));
        for(const {x,y,w,h,base,pupil,closed,composite} of eyes){
          if(open>.98&&gx===0&&gy===0)continue;
          const c=composite.getContext("2d");c.clearRect(0,0,w,h);c.globalCompositeOperation="source-over";c.drawImage(base,0,0);
          c.globalCompositeOperation="source-atop";c.drawImage(pupil,gx,gy);c.globalCompositeOperation="source-over";
          const left=x-pivot[0],top=y-pivot[1],height=Math.max(2,Math.round(h*open));
          ctx.drawImage(closed,left,top);
          ctx.drawImage(composite,left,top+Math.round((h-height)/2),w,height);
        }
      },
      destroy(){for(const e of eyes)for(const key of ["base","pupil","closed","composite"]) {e[key].width=1;e[key].height=1;}}
    };
  }catch{
    for(const e of eyes)for(const key of ["base","pupil","closed","composite"]){e[key].width=1;e[key].height=1;}
    return null;
  }
}
