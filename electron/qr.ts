// A QR code for the "Connect my phone" window, without a library: one size (version 3, level L, up to 53 letters), one mask.

const SIZE = 29;
const DATA = 55; // bytes that carry the text
const ECC = 15; // bytes that repair a smudge

// Counting in the field GF(256), as the QR standard wants it for the repair bytes.
const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) (EXP[i] = x), (LOG[x] = i), (x = x & 128 ? ((x << 1) ^ 0x11d) & 255 : x << 1);
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function repair(data: number[]): number[] {
  let gen = [1];
  for (let i = 0; i < ECC; i++) gen = [...gen, 0].map((c, j) => c ^ (j ? mul(gen[j - 1], EXP[i]) : 0));
  const rest = [...data, ...Array<number>(ECC).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i];
    if (f) gen.forEach((g, j) => (rest[i + j] ^= mul(g, f)));
  }
  return rest.slice(data.length);
}

/** Rows of dark (true) and light squares. */
export function qr(text: string): boolean[][] {
  const bytes = [...Buffer.from(text, 'utf8')];
  if (bytes.length > DATA - 2) throw new Error('qr-too-long');
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map((b) => b.toString(2).padStart(8, '0')).join('') + '0000';
  const data = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11) data.push(pad);
  bits = [...data, ...repair(data)].map((b) => b.toString(2).padStart(8, '0')).join('');

  const m: (boolean | null)[][] = Array.from({ length: SIZE }, () => Array<boolean | null>(SIZE).fill(null));
  const finder = (r: number, c: number) => {
    for (let y = -1; y < 8; y++)
      for (let x = -1; x < 8; x++) {
        const ring = Math.max(Math.abs(y - 3), Math.abs(x - 3));
        if (m[r + y] && c + x >= 0 && c + x < SIZE) m[r + y][c + x] = ring < 4 && ring !== 2;
      }
  };
  finder(0, 0), finder(0, SIZE - 7), finder(SIZE - 7, 0);
  for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) m[22 + y][22 + x] = Math.max(Math.abs(y), Math.abs(x)) !== 1;
  for (let i = 8; i < SIZE - 8; i++) m[6][i] = m[i][6] = i % 2 === 0;
  m[SIZE - 8][8] = true;
  // "Level L, mask 0", written twice around the corners.
  [...'111011111000100'].forEach((b, i) => {
    m[i < 8 ? 8 : i === 8 ? 7 : 14 - i][i < 6 ? i : i === 6 ? 7 : 8] = b === '1';
    if (i < 7) m[SIZE - 1 - i][8] = b === '1';
    else m[8][SIZE - 15 + i] = b === '1';
  });
  let n = 0;
  for (let right = SIZE - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--; // the dotted line stands here
    for (let i = 0; i < SIZE; i++)
      for (const c of [right, right - 1]) {
        const r = up ? SIZE - 1 - i : i;
        if (m[r][c] === null) m[r][c] = (bits[n++] === '1') !== ((r + c) % 2 === 0);
      }
  }
  return m as boolean[][];
}

/** The same as a picture, with the white edge that cameras need. */
export const qrSvg = (text: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${SIZE + 8} ${SIZE + 8}" shape-rendering="crispEdges"><path fill="#fff" d="M-4-4h${SIZE + 8}v${SIZE + 8}h-${SIZE + 8}z"/><path d="${qr(text).flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')}"/></svg>`;
