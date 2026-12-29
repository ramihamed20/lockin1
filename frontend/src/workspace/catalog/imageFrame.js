// Page coordinates are normalized independently on each axis. Rotate in
// physical space, then map the result into the annotation's selection box.
export function imageFrame(item, aspect) {
  const angle = item.rotation || 0;
  const sideways = angle % 180 !== 0;
  return {
    cx: item.x + item.width / 2, cy: item.y + item.height / 2, angle,
    width: sideways ? item.height * aspect : item.width,
    height: sideways ? item.width : item.height * aspect
  };
}


// A Focus mutation has a 128 KiB envelope. Keep small originals and fit
// larger imports once at insertion, never during pointer movement or sync.
export function imageForSync(image) {
  if (image.src.length <= 120000) return image.src;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  for (let edge = 1600; edge >= 100; edge = Math.floor(edge * .75)) {
    const ratio = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/webp", .86);
    if (data.startsWith("data:image/") && data.length <= 120000) return data;
  }
  throw new Error("Image exceeds annotation size limit");
}
