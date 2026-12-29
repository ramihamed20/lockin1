// Draw once on insertion. Ordinary PNG annotations work offline and on
// clients that predate this palette, without accepting user-provided SVG.
const designs = [
  ["A+", "#ffafbd", "M12 19L50 7 88 19 94 59 76 87 24 87 6 59Z"],
  ["π", "#96e5cb", "M50 6A44 44 0 1 1 49.99 6Z"],
  ["E=mc²", "#ffe086", "M9 24Q50 8 91 24L93 74Q50 90 7 74Z"],
  ["★", "#ffc768", "M50 4L65 32 96 38 74 60 79 93 50 78 21 93 26 60 4 38 35 32Z"],
  ["?!", "#ada5ff", "M8 16Q50 5 92 16V70L65 74 42 94 40 75 8 70Z"],
  ["✓", "#95dcff", "M50 5L65 14 82 16 86 35 95 50 86 65 82 84 65 86 50 95 35 86 18 84 14 65 5 50 14 35 18 16 35 14Z"],
  ["H₂O", "#88dff3", "M50 5Q89 43 89 58A39 36 0 0 1 11 58Q11 43 50 5Z"],
  ["∞", "#f3acdf", "M6 50Q8 10 50 19Q92 10 94 50Q92 90 50 81Q8 90 6 50Z"]
];

function stickerPng(design) {
  const [label, fill, path] = design;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 480;
  const ctx = canvas.getContext("2d");
  ctx.scale(4.8, 4.8);
  const badge = new window.Path2D(path);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "white";
  ctx.lineWidth = 8;
  ctx.stroke(badge);
  ctx.fillStyle = fill;
  ctx.fill(badge);
  ctx.lineWidth = 2;
  ctx.fillStyle = ctx.strokeStyle = "#202544";
  ctx.stroke(badge);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 44px system-ui";
  ctx.fillText(label, 50, label === "H₂O" ? 61 : 50, 67);
  return canvas.toDataURL("image/png");
}

export function StudyStickers({ insert, t }) {
  return <details className="study-stickers">
    <summary>{t("focus.stickers")}</summary>
    <div>{designs.map(design => <button key={design[0]} type="button" aria-label={design[0]} onClick={() => insert(stickerPng(design))}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <path d={design[2]} fill={design[1]} stroke="#202544" strokeWidth="2" />
        <text x="50" y={design[0] === "H₂O" ? 70 : 62} textAnchor="middle" fill="#202544" fontWeight="900" fontSize={Math.min(44, 108 / design[0].length)}>{design[0]}</text>
      </svg>
    </button>)}</div>
  </details>;
}
