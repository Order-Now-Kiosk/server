// 사진 파일의 앞머리와 투명도를 읽는다. 크기를 바꾸는 일은 Cloudflare Images 가 한다 (src/worker/photos.ts)
const text = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length))
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const PNG_HEAD = '\x89PNG\r\n\x1a\n'

export interface ImageHead { type: 'image/png' | 'image/webp'; width: number; height: number }
/** 파일 이름이나 보낸 쪽의 말을 믿지 않고 내용으로 본다. PNG 나 WebP 가 아니면 null */
export function readHead(b: Uint8Array): ImageHead | null {
  if (b.length < 30) return null
  const v = viewOf(b)
  if (text(b, 0, 8) === PNG_HEAD && text(b, 12, 4) === 'IHDR') return { type: 'image/png', width: v.getUint32(16), height: v.getUint32(20) }
  if (text(b, 0, 4) !== 'RIFF' || text(b, 8, 4) !== 'WEBP') return null
  const webp = (width: number, height: number): ImageHead => ({ type: 'image/webp', width, height })
  const kind = text(b, 12, 4), at24 = (i: number) => v.getUint16(i, true) | (b[i + 2]! << 16)
  if (kind === 'VP8X') return webp(at24(24) + 1, at24(27) + 1)
  if (kind === 'VP8L' && b[20] === 0x2f) {
    const bits = v.getUint32(21, true)
    return webp((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
  }
  return kind === 'VP8 ' ? webp(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff) : null
}

/* ── PNG 의 투명도 ── */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
export interface Alpha { width: number; height: number; /** 점마다 0(투명)~255 */ alpha: Uint8Array }

/** 줄마다 걸린 필터를 푼다. 앞줄과 왼쪽 점에서 얼마나 달라졌는지로 적혀 있다 */
function unfilter(raw: Uint8Array, height: number, stride: number, step: number): Uint8Array {
  const out = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!, from = y * (stride + 1) + 1, to = y * stride
    for (let i = 0; i < stride; i++) {
      const left = i >= step ? out[to + i - step]! : 0, up = y ? out[to + i - stride]! : 0, corner = y && i >= step ? out[to + i - stride - step]! : 0
      let guess = 0
      if (filter === 1) guess = left
      else if (filter === 2) guess = up
      else if (filter === 3) guess = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner)
        guess = a <= b && a <= c ? left : b <= c ? up : corner
      }
      out[to + i] = raw[from + i]! + guess
    }
  }
  return out
}

export async function readAlpha(png: Uint8Array<ArrayBuffer>): Promise<Alpha> {
  const v = viewOf(png), parts: Uint8Array<ArrayBuffer>[] = []
  let width = 0, height = 0, depth = 8, color = 6, palette: Uint8Array = new Uint8Array()
  for (let at = 8; at + 12 <= png.length;) {
    const length = v.getUint32(at), kind = text(png, at + 4, 4), data = png.subarray(at + 8, at + 8 + length)
    if (kind === 'IHDR') {
      [width, height, depth, color] = [v.getUint32(at + 8), v.getUint32(at + 12), data[8]!, data[9]!]
      if (data[12]) throw new Error('나눠 적은(interlace) PNG 는 못 읽습니다')
    } else if (kind === 'tRNS') palette = data
    else if (kind === 'IDAT') parts.push(data)
    at += 12 + length
  }
  const channels = CHANNELS[color]!, bits = depth * channels, stride = Math.ceil((width * bits) / 8), step = Math.max(1, bits >> 3)
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
  if (raw.length < height * (stride + 1)) throw new Error('PNG 가 잘렸습니다')

  const pixels = unfilter(raw, height, stride, step), alpha = new Uint8Array(width * height).fill(255)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (color === 4 || color === 6) alpha[y * width + x] = pixels[y * stride + x * step + step - depth / 8]!
      else if (color === 3) {
        const byte = pixels[y * stride + ((x * depth) >> 3)]!, index = (byte >> (8 - depth - ((x * depth) % 8))) & ((1 << depth) - 1)
        alpha[y * width + x] = palette[index] ?? 255
      }
    }
  }
  return { width, height, alpha }
}
