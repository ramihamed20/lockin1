"""Crop the unchanged source PNG using the approved polygons. Requires Pillow."""
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageChops

data=json.load(sys.stdin)
image=Image.open(data["image"]).convert("RGBA")
output=Path(data["output"])
output.mkdir(parents=True,exist_ok=True)
result=[]
for index,piece in enumerate(data["pieces"]):
    points=[tuple(map(float,p.split(","))) for p in piece["polygon"].split()]
    import math
    x0=max(0,math.floor(min(p[0] for p in points)))
    y0=max(0,math.floor(min(p[1] for p in points)))
    x1=min(image.width,math.ceil(max(p[0] for p in points)))
    y1=min(image.height,math.ceil(max(p[1] for p in points)))
    if x1<=x0 or y1<=y0: raise ValueError("Invalid mask: "+piece["name"])
    sprite=image.crop((x0,y0,x1,y1))
    mask=Image.new("L",sprite.size,0)
    ImageDraw.Draw(mask).polygon([(x-x0,y-y0) for x,y in points],fill=255)
    sprite.putalpha(ImageChops.multiply(sprite.getchannel("A"),mask))
    name=f"part-{index}.png"
    sprite.save(output/name,optimize=True)
    result.append({"file":name,"centerX":(x0+x1)/2,"centerY":(y0+y1)/2,"width":x1-x0,"height":y1-y0})
print(json.dumps(result))
