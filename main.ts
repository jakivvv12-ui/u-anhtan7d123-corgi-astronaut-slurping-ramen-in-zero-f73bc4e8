// Corgi Astronaut Slurping Ramen in Zero Gravity
// Pure-Node raster renderer: draws a 1024x1024 PNG with no dependencies.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024, H = 1024;
const buf = new Uint8Array(W * H * 4);

type Col = [number, number, number, number];
const C = (r: number, g: number, b: number, a = 255): Col => [r, g, b, a];

let clip: { x: number; y: number; r: number } | null = null;

function blend(x: number, y: number, c: Col) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  if (clip) {
    const dx = x - clip.x, dy = y - clip.y;
    if (dx * dx + dy * dy > clip.r * clip.r) return;
  }
  const i = (y * W + x) * 4;
  const a = c[3] / 255;
  buf[i] = Math.round(c[0] * a + buf[i] * (1 - a));
  buf[i + 1] = Math.round(c[1] * a + buf[i + 1] * (1 - a));
  buf[i + 2] = Math.round(c[2] * a + buf[i + 2] * (1 - a));
  buf[i + 3] = 255;
}

// shape filled where dist(x,y) <= 0, with 1.5px anti-aliased edge
function shape(x0: number, y0: number, x1: number, y1: number,
               dist: (x: number, y: number) => number, c: Col) {
  const xa = Math.max(0, Math.floor(x0)), xb = Math.min(W - 1, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H - 1, Math.ceil(y1));
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
    const d = dist(x + 0.5, y + 0.5);
    if (d <= -0.75) blend(x, y, c);
    else if (d < 0.75) blend(x, y, [c[0], c[1], c[2], Math.round(c[3] * (0.75 - d) / 1.5)]);
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, c: Col) {
  const R = Math.max(rx, ry) + 2, cs = Math.cos(rot), sn = Math.sin(rot);
  shape(cx - R, cy - R, cx + R, cy + R, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cs + dy * sn) / rx, v = (-dx * sn + dy * cs) / ry;
    return (Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry);
  }, c);
}
const circle = (cx: number, cy: number, r: number, c: Col) => ellipse(cx, cy, r, r, 0, c);

function ring(cx: number, cy: number, r: number, w: number, c: Col) {
  shape(cx - r - w, cy - r - w, cx + r + w, cy + r + w,
    (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2, c);
}

function capsule(x1: number, y1: number, x2: number, y2: number, w: number, c: Col) {
  const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy || 1;
  shape(Math.min(x1, x2) - w, Math.min(y1, y2) - w, Math.max(x1, x2) + w, Math.max(y1, y2) + w,
    (x, y) => {
      let t = ((x - x1) * dx + (y - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) - w / 2;
    }, c);
}

function rrect(x: number, y: number, w: number, h: number, r: number, c: Col) {
  shape(x - 2, y - 2, x + w + 2, y + h + 2, (px, py) => {
    const qx = Math.abs(px - (x + w / 2)) - (w / 2 - r);
    const qy = Math.abs(py - (y + h / 2)) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }, c);
}

function poly(pts: [number, number][], c: Col) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  shape(Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2, (x, y) => {
    let inside = false, dmin = 1e9;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      const dx = xj - xi, dy = yj - yi, l2 = dx * dx + dy * dy || 1;
      let t = ((x - xi) * dx + (y - yi) * dy) / l2;
      t = Math.max(0, Math.min(1, t));
      dmin = Math.min(dmin, Math.hypot(x - (xi + t * dx), y - (yi + t * dy)));
    }
    return inside ? -dmin : dmin;
  }, c);
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number, w: number, c: Col) {
  const n = 28;
  let px = cx + r * Math.cos(a0), py = cy + r * Math.sin(a0);
  for (let i = 1; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    capsule(px, py, x, y, w, c);
    px = x; py = y;
  }
}

function sparkle(cx: number, cy: number, r: number, c: Col) {
  poly([[cx, cy - r], [cx + r * 0.22, cy - r * 0.22], [cx + r, cy], [cx + r * 0.22, cy + r * 0.22],
        [cx, cy + r], [cx - r * 0.22, cy + r * 0.22], [cx - r, cy], [cx - r * 0.22, cy - r * 0.22]], c);
}

// deterministic pseudo-random for stars
let seed = 1234567;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

// ---------- background: spaceship cabin ----------
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const t = y / H;
  blend(x, y, C(Math.round(16 + 14 * t), Math.round(38 + 30 * t), Math.round(66 + 34 * t)));
}
// wall panel seams + rivets
for (const x of [128, 896]) capsule(x, 0, x, H, 4, C(10, 26, 48, 120));
capsule(0, 872, W, 872, 4, C(10, 26, 48, 120));
for (let i = 0; i < 9; i++) {
  circle(128, 70 + i * 112, 6, C(120, 160, 190, 160));
  circle(896, 70 + i * 112, 6, C(120, 160, 190, 160));
}
// soft glow behind corgi
ellipse(430, 540, 360, 360, 0, C(70, 130, 170, 46));

// ---------- round window with Earth ----------
const wx = 742, wy = 292, wr = 238;
circle(wx, wy, wr + 26, C(52, 66, 84));
circle(wx, wy, wr + 12, C(150, 168, 186));
clip = { x: wx, y: wy, r: wr };
circle(wx, wy, wr, C(6, 12, 34));
for (let i = 0; i < 130; i++) {
  const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * (wr - 8);
  const sx = wx + d * Math.cos(a), sy = wy + d * Math.sin(a);
  circle(sx, sy, rnd() < 0.12 ? 3.2 : 1.8, C(255, 255, 240, 140 + Math.floor(rnd() * 115)));
}
// Earth
const ex = 806, ey = 392, er = 168;
circle(ex, ey, er, C(38, 110, 205));
ellipse(ex - 52, ey - 66, 74, 44, -0.5, C(64, 168, 96));
ellipse(ex + 62, ey - 18, 58, 74, 0.4, C(52, 152, 88));
ellipse(ex - 18, ey + 74, 66, 38, 0.25, C(84, 182, 104));
ellipse(ex + 96, ey + 88, 40, 26, -0.3, C(64, 168, 96));
ellipse(ex - 104, ey + 22, 36, 52, 0.5, C(52, 152, 88));
// clouds
for (const [cx2, cy2, rx2] of [[740, 300, 52], [862, 352, 62], [782, 452, 56], [896, 470, 40], [706, 402, 36]] as const) {
  ellipse(cx2, cy2, rx2, 11, -0.12, C(255, 255, 255, 140));
  ellipse(cx2 - rx2 * 0.3, cy2 - 8, rx2 * 0.5, 9, -0.12, C(255, 255, 255, 120));
}
// atmosphere rim light
arc(ex, ey, er - 4, Math.PI * 0.95, Math.PI * 1.75, 9, C(150, 215, 255, 200));
clip = null;
ring(wx, wy, wr + 6, 14, C(178, 194, 210));
ring(wx, wy, wr - 2, 5, C(90, 110, 132));
for (let i = 0; i < 12; i++) {
  const a = i / 12 * Math.PI * 2;
  circle(wx + (wr + 19) * Math.cos(a), wy + (wr + 19) * Math.sin(a), 7, C(96, 114, 134));
}
// window glass sheen
ellipse(wx - 96, wy - 108, 96, 40, -0.6, C(255, 255, 255, 34));

// ---------- corgi astronaut ----------
const tilt = -0.16;
// backpack
rrect(196, 500, 96, 210, 34, C(232, 126, 52));
rrect(214, 528, 60, 70, 16, C(250, 170, 92));
circle(244, 648, 17, C(64, 190, 200));
// tail puff behind suit
circle(258, 742, 44, C(250, 244, 232));
// legs (short corgi legs in suit) + boots
capsule(356, 736, 322, 828, 62, C(240, 244, 248));
capsule(492, 742, 534, 830, 62, C(240, 244, 248));
ellipse(312, 846, 52, 30, -0.25, C(38, 150, 168));
ellipse(548, 848, 52, 30, 0.25, C(38, 150, 168));
// body suit
ellipse(428, 628, 196, 158, tilt, C(244, 247, 250));
ellipse(428, 656, 148, 112, tilt, C(226, 234, 242));
// suit shading + belt
arc(428, 628, 178, Math.PI * 0.15, Math.PI * 0.75, 16, C(196, 208, 222, 150));
capsule(292, 716, 566, 676, 30, C(38, 150, 168));
rrect(398, 676, 58, 40, 10, C(250, 196, 64));
// chest control panel
rrect(374, 592, 114, 72, 16, C(52, 70, 96));
circle(402, 616, 12, C(244, 92, 84));
circle(436, 616, 12, C(84, 204, 140));
circle(470, 616, 12, C(250, 196, 64));
rrect(392, 638, 78, 13, 6, C(140, 200, 230));
// mission patch (planet, no text)
circle(312, 626, 28, C(38, 110, 205));
ellipse(312, 626, 41, 12, -0.35, C(250, 196, 64));
ring(312, 626, 28, 5, C(255, 255, 255));
// left arm waving
capsule(282, 584, 196, 492, 58, C(244, 247, 250));
circle(188, 478, 34, C(238, 146, 64));
circle(188, 478, 17, C(250, 196, 150));
// right arm reaching to chopsticks
capsule(574, 596, 664, 540, 58, C(244, 247, 250));

// ---------- head inside helmet ----------
const hx = 424, hy = 392;
// ears
ellipse(hx - 104, hy - 118, 44, 84, -0.38, C(238, 146, 64));
ellipse(hx + 104, hy - 118, 44, 84, 0.38, C(238, 146, 64));
ellipse(hx - 104, hy - 112, 23, 56, -0.38, C(250, 170, 160));
ellipse(hx + 104, hy - 112, 23, 56, 0.38, C(250, 170, 160));
// head
ellipse(hx, hy, 138, 122, 0, C(244, 158, 74));
// white blaze + muzzle
ellipse(hx, hy - 58, 40, 66, 0, C(253, 248, 238));
ellipse(hx, hy + 52, 84, 60, 0, C(253, 248, 238));
// happy closed eyes (arcs)
arc(hx - 62, hy - 6, 26, Math.PI * 1.08, Math.PI * 1.92, 11, C(58, 36, 28));
arc(hx + 62, hy - 6, 26, Math.PI * 1.08, Math.PI * 1.92, 11, C(58, 36, 28));
// brows raised in delight
arc(hx - 62, hy - 34, 30, Math.PI * 1.15, Math.PI * 1.85, 8, C(190, 104, 44));
arc(hx + 62, hy - 34, 30, Math.PI * 1.15, Math.PI * 1.85, 8, C(190, 104, 44));
// blush
ellipse(hx - 102, hy + 44, 26, 15, 0, C(250, 140, 130, 170));
ellipse(hx + 102, hy + 44, 26, 15, 0, C(250, 140, 130, 170));
// nose
ellipse(hx, hy + 34, 25, 17, 0, C(58, 36, 40));
ellipse(hx - 8, hy + 28, 8, 5, -0.4, C(255, 255, 255, 190));
// open slurping mouth + tongue
ellipse(hx + 6, hy + 76, 34, 27, 0, C(128, 44, 48));
ellipse(hx + 8, hy + 90, 22, 14, 0, C(250, 130, 150));
// helmet bubble + rim + sheen
circle(hx, hy - 6, 196, C(170, 220, 250, 42));
ring(hx, hy - 6, 196, 13, C(240, 246, 250));
ring(hx, hy - 6, 187, 4, C(150, 190, 215, 200));
arc(hx, hy - 6, 168, Math.PI * 1.12, Math.PI * 1.52, 15, C(255, 255, 255, 120));
ellipse(hx - 118, hy - 128, 52, 20, -0.65, C(255, 255, 255, 110));
// helmet base ring (curved collar)
arc(hx, hy - 6, 196, Math.PI * 0.18, Math.PI * 0.82, 24, C(150, 168, 186));
arc(hx, hy - 6, 196, Math.PI * 0.18, Math.PI * 0.82, 8, C(190, 204, 218));

// ---------- floating ramen cup + chopsticks + noodles ----------
const cupX = 726, cupY = 622;
// steam curls
for (const off of [-52, 0, 52]) {
  let px = cupX + off, py = cupY - 66;
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    const x = cupX + off + Math.sin(t * 5.2 + off) * 13, y = cupY - 66 - t * 74;
    capsule(px, py, x, y, 9, C(255, 255, 255, 105));
    px = x; py = y;
  }
}
// cup body (trapezoid) + stripes
poly([[cupX - 108, cupY - 46], [cupX + 108, cupY - 46], [cupX + 78, cupY + 104], [cupX - 78, cupY + 104]], C(250, 248, 242));
poly([[cupX - 99, cupY + 2], [cupX + 99, cupY + 2], [cupX + 93, cupY + 34], [cupX - 93, cupY + 34]], C(224, 62, 58));
poly([[cupX - 88, cupY + 52], [cupX + 88, cupY + 52], [cupX + 83, cupY + 78], [cupX - 83, cupY + 78]], C(38, 150, 168));
circle(cupX, cupY + 18, 21, C(250, 196, 64));
circle(cupX, cupY + 18, 12, C(244, 158, 74));
// broth surface + toppings in cup
ellipse(cupX, cupY - 46, 108, 30, 0, C(244, 178, 84));
ellipse(cupX, cupY - 48, 92, 23, 0, C(250, 200, 110));
circle(cupX - 48, cupY - 54, 17, C(255, 252, 244)); // egg white
circle(cupX - 48, cupY - 54, 9, C(250, 168, 44));   // yolk
circle(cupX + 44, cupY - 58, 15, C(255, 252, 244)); // narutomaki
arc(cupX + 44, cupY - 58, 8, 0, Math.PI * 1.6, 5, C(244, 120, 150));
for (const [gx, gy] of [[-8, -62], [16, -44], [-72, -40], [72, -42]] as const)
  ring(cupX + gx, cupY + gy, 7, 5, C(84, 180, 96));
// noodle strands floating from cup to mouth
const mouthX = hx + 30, mouthY = hy + 72;
for (let s = 0; s < 6; s++) {
  const sx = cupX - 58 + s * 21, sy = cupY - 60;
  let px = sx, py = sy;
  for (let i = 1; i <= 30; i++) {
    const t = i / 30;
    const x = sx + (mouthX - sx) * t + Math.sin(t * 9 + s * 1.7) * 20 * Math.sin(t * Math.PI);
    const y = sy + (mouthY - sy) * t - Math.sin(t * Math.PI) * 58 + Math.cos(t * 7 + s) * 9;
    capsule(px, py, x, y, 6.5, s % 2 ? C(252, 214, 120) : C(246, 198, 96));
    px = x; py = y;
  }
}
// one loose noodle strand drifting free (zero-g)
arc(168, 826, 26, Math.PI * 0.15, Math.PI * 1.5, 6.5, C(252, 214, 120));
capsule(142, 818, 112, 792, 6.5, C(252, 214, 120));
// chopsticks from paw into cup, long ends sticking up past the paw
capsule(612, 470, cupX - 14, cupY - 72, 11, C(150, 96, 52));
capsule(640, 458, cupX + 26, cupY - 78, 11, C(178, 120, 66));
circle(672, 540, 33, C(238, 146, 64)); // paw gripping
circle(672, 540, 16, C(250, 196, 150));
// floating broth droplets + green onions
for (const [dx, dy, r] of [[596, 428, 13], [640, 478, 9], [560, 506, 8], [700, 452, 10], [618, 376, 7]] as const) {
  circle(dx, dy, r, C(250, 196, 110));
  circle(dx - r * 0.35, dy - r * 0.35, r * 0.32, C(255, 255, 255, 220));
}
ring(566, 448, 10, 6, C(84, 180, 96));
ring(664, 402, 8, 5, C(84, 180, 96));
// floating spoon + egg half drifting away
capsule(846, 742, 902, 806, 13, C(190, 204, 218));
ellipse(838, 730, 30, 21, -0.7, C(210, 222, 234));
ellipse(150, 700, 34, 26, 0.5, C(255, 252, 244));
circle(150, 700, 15, C(250, 168, 44));
// sparkles
sparkle(150, 300, 26, C(255, 226, 130));
sparkle(880, 612, 20, C(255, 226, 130));
sparkle(238, 150, 17, C(170, 225, 255));
sparkle(920, 140, 15, C(255, 255, 255, 200));
sparkle(96, 520, 15, C(170, 225, 255, 200));

// vignette
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const d = Math.hypot(x - 512, y - 512) / 724;
  if (d > 0.72) blend(x, y, C(4, 8, 20, Math.round((d - 0.72) * 130)));
}

// ---------- PNG encode ----------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0;
  raw.set(buf.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
