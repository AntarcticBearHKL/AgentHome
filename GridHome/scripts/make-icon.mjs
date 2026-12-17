import fs from 'node:fs'
import { PNG } from 'pngjs'
import pngToIco from 'png-to-ico'

const size = 512
const margin = 38
const inner = size - margin * 2
const radius = 112
const png = new PNG({ width: size, height: size })

const accent = [185, 111, 61, 255]
const cream = [251, 246, 239, 150]
const creamSoft = [251, 246, 239, 26]

function insideRounded(x, y, left, top, width, height, r) {
  if (x < left || y < top || x >= left + width || y >= top + height) return false
  const cx = Math.min(Math.max(x, left + r), left + width - r)
  const cy = Math.min(Math.max(y, top + r), top + height - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r ** 2
}

function setPixel(x, y, color) {
  if (x < 0 || y < 0 || x >= size || y >= size) return
  const index = (y * size + x) * 4
  const alpha = color[3] / 255
  const dstAlpha = png.data[index + 3] / 255
  const outAlpha = alpha + dstAlpha * (1 - alpha)
  if (outAlpha === 0) return
  png.data[index] = Math.round((color[0] * alpha + png.data[index] * dstAlpha * (1 - alpha)) / outAlpha)
  png.data[index + 1] = Math.round((color[1] * alpha + png.data[index + 1] * dstAlpha * (1 - alpha)) / outAlpha)
  png.data[index + 2] = Math.round((color[2] * alpha + png.data[index + 2] * dstAlpha * (1 - alpha)) / outAlpha)
  png.data[index + 3] = Math.round(outAlpha * 255)
}

for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    if (insideRounded(x, y, margin, margin, inner, inner, radius)) setPixel(x, y, accent)
  }
}

const cell = inner / 4
for (let i = 1; i < 4; i += 1) {
  const at = margin + cell * i
  for (let y = margin + 20; y < margin + inner - 20; y += 1) {
    for (let d = -3; d <= 3; d += 1) setPixel(Math.round(at + d), y, cream)
  }
  for (let x = margin + 20; x < margin + inner - 20; x += 1) {
    for (let d = -3; d <= 3; d += 1) setPixel(x, Math.round(at + d), cream)
  }
}

for (let y = Math.ceil(margin + cell * 2); y < margin + cell * 3; y += 1) {
  for (let x = Math.ceil(margin + cell); x < margin + cell * 2; x += 1) {
    setPixel(x, y, creamSoft)
  }
}

fs.mkdirSync('build', { recursive: true })
const pngBuffer = PNG.sync.write(png)
fs.writeFileSync('build/icon.png', pngBuffer)
const icoBuffer = await pngToIco(pngBuffer)
fs.writeFileSync('build/icon.ico', icoBuffer)
console.log('build/icon.png', pngBuffer.length, 'bytes')
console.log('build/icon.ico', icoBuffer.length, 'bytes')
