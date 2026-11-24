// Minimal QR encoder: byte mode, ECC level M, versions 1..10. Returns a boolean matrix.

const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
;(() => {
  let x = 1
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x
    LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255]
})()

function mul (a, b) {
  if (a === 0 || b === 0) return 0
  return EXP[LOG[a] + LOG[b]]
}

function generator (degree) {
  let poly = [1]
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0)
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= mul(poly[j], 1)
      next[j + 1] ^= mul(poly[j], EXP[i])
    }
    poly = next
  }
  return poly
}

function eccFor (data, degree) {
  const gen = generator(degree)
  const rest = new Array(degree).fill(0)
  for (const byte of data) {
    const factor = byte ^ rest[0]
    rest.shift()
    rest.push(0)
    if (factor !== 0) {
      for (let i = 0; i < degree; i += 1) rest[i] ^= mul(gen[i + 1], factor)
    }
  }
  return rest
}

// version -> [eccCodewordsPerBlock, blocksGroup1, dataPerBlock1, blocksGroup2, dataPerBlock2]
const BLOCKS = {
  1: [10, 1, 16, 0, 0],
  2: [16, 1, 28, 0, 0],
  3: [26, 1, 44, 0, 0],
  4: [18, 2, 32, 0, 0],
  5: [24, 2, 43, 0, 0],
  6: [16, 4, 27, 0, 0],
  7: [18, 4, 31, 0, 0],
  8: [22, 2, 38, 2, 39],
  9: [22, 3, 36, 2, 37],
  10: [26, 4, 43, 1, 44],
  11: [30, 1, 50, 4, 51],
  12: [22, 6, 36, 2, 37],
  13: [22, 8, 37, 1, 38],
  14: [24, 4, 40, 5, 41],
  15: [24, 5, 41, 5, 42]
}

const ALIGN = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66], 15: [6, 26, 48, 70]
}

export function capacity (version, blocks) {
  const [ecc, b1, d1, b2, d2] = blocks
  return { ecc, total: b1 * d1 + b2 * d2 + (b1 + b2) * ecc, data: b1 * d1 + b2 * d2 }
}

export function encode (text, level = 'M', forceMask = -1) {
  const bytes = Buffer.from(text, 'utf8')
  let version = 0
  let spec = undefined
  for (let v = 1; v <= 15; v += 1) {
    const candidate = BLOCKS[v]
    const cap = capacity(v, candidate).data
    const header = v <= 9 ? 12 : 20 // 4 bit mode + count bits (8 or 16)
    if (cap * 8 >= header + bytes.length * 8) { version = v; spec = candidate; break }
  }
  if (spec === undefined) throw new Error('too much data')
  const cap = capacity(version, spec)

  // Build the bit stream: mode 0100, length, data, terminator, padding.
  const bits = []
  const push = (value, length) => { for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1) }
  push(0b0100, 4)
  push(bytes.length, version <= 9 ? 8 : 16)
  for (const byte of bytes) push(byte, 8)
  const capacityBits = cap.data * 8
  push(0, Math.min(4, capacityBits - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)
  const data = []
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j]
    data.push(byte)
  }
  for (let pad = 0xec; data.length < cap.data; pad ^= 0xec ^ 0x11) data.push(pad)

  // Split into blocks, append ECC, then interleave.
  const blocks = []
  let offset = 0
  const sizes = []
  for (let i = 0; i < spec[1]; i += 1) sizes.push(spec[2])
  for (let i = 0; i < spec[3]; i += 1) sizes.push(spec[4])
  for (const size of sizes) {
    const chunk = data.slice(offset, offset + size)
    offset += size
    blocks.push({ chunk, ecc: eccFor(chunk, cap.ecc) })
  }
  const codewords = []
  const maxSize = Math.max(...sizes)
  for (let i = 0; i < maxSize; i += 1) {
    for (const block of blocks) if (i < block.chunk.length) codewords.push(block.chunk[i])
  }
  for (let i = 0; i < cap.ecc; i += 1) {
    for (const block of blocks) codewords.push(block.ecc[i])
  }

  const size = version * 4 + 17
  const modules = []
  const reserved = []
  for (let y = 0; y < size; y += 1) {
    modules.push(new Array(size).fill(false))
    reserved.push(new Array(size).fill(false))
  }
  const set = (x, y, dark) => { modules[y][x] = dark; reserved[y][x] = true }

  // Finder patterns and separators.
  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let y = -1; y <= 7; y += 1) {
      for (let x = -1; x <= 7; x += 1) {
        const px = ox + x
        const py = oy + y
        if (px < 0 || py < 0 || px >= size || py >= size) continue
        const dark = x >= 0 && x <= 6 && y >= 0 && y <= 6 &&
          (x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4))
        set(px, py, dark)
      }
    }
  }

  // Timing patterns.
  for (let i = 8; i < size - 8; i += 1) {
    set(i, 6, i % 2 === 0)
    set(6, i, i % 2 === 0)
  }

  // Alignment patterns: every combination except the three that collide with finders.
  const centers = ALIGN[version]
  const last = centers.length - 1
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue
      const cx = centers[j]
      const cy = centers[i]
      for (let y = -2; y <= 2; y += 1) {
        for (let x = -2; x <= 2; x += 1) {
          const dark = Math.max(Math.abs(x), Math.abs(y)) !== 1
          set(cx + x, cy + y, dark)
        }
      }
    }
  }

  // Reserve format areas so data placement skips them.
  for (let i = 0; i < 9; i += 1) {
    if (!reserved[8][i]) reserved[8][i] = true
    if (!reserved[i][8]) reserved[i][8] = true
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][size - 1 - i] = true
    reserved[size - 1 - i][8] = true
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        reserved[size - 11 + j][i] = true
        reserved[i][size - 11 + j] = true
      }
    }
  }

  // Place data bits in the zigzag order.
  let bitIndex = 0
  const totalBits = codewords.length * 8
  const nextBit = () => {
    if (bitIndex >= totalBits) return 0
    const byte = codewords[bitIndex >> 3]
    const bit = (byte >>> (7 - (bitIndex & 7))) & 1
    bitIndex += 1
    return bit
  }
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j
        const upward = ((right + 1) & 2) === 0
        const y = upward ? size - 1 - vert : vert
        if (reserved[y][x]) continue
        modules[y][x] = nextBit() === 1
      }
    }
  }

  const levelBits = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 }[level]
  const writeVersionInfo = (grid) => {
    if (version < 7) return
    let rem = version
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const bits = (version << 12) | rem
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) === 1
      grid[Math.floor(i / 3)][size - 11 + (i % 3)] = dark
      grid[size - 11 + (i % 3)][Math.floor(i / 3)] = dark
    }
  }
  const applyMask = (mask) => {
    const out = modules.map((row) => row.slice())
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (reserved[y][x]) continue
        let invert = false
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break
          case 1: invert = y % 2 === 0; break
          case 2: invert = x % 3 === 0; break
          case 3: invert = (x + y) % 3 === 0; break
          case 4: invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; break
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break
          case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break
        }
        if (invert) out[y][x] = !out[y][x]
      }
    }
    return out
  }

  let best = undefined
  let bestScore = Infinity
  for (let mask = 0; mask < 8; mask += 1) {
    if (forceMask >= 0 && mask !== forceMask) continue
    const grid = applyMask(mask)
    writeFormat(grid, reserved, size, levelBits, mask, set)
    writeVersionInfo(grid)
    const score = penalty(grid, size)
    if (score < bestScore) { bestScore = score; best = grid }
  }
  return best
}

function writeFormat (grid, reserved, size, levelBits, mask, set) {
  const data = (levelBits << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  const bits = ((data << 10) | rem) ^ 0x5412
  const bit = (i) => ((bits >>> i) & 1) === 1
  // Around the top-left finder: bits 0-5 in column 8, bits 9-14 in row 8.
  for (let i = 0; i <= 5; i += 1) grid[i][8] = bit(i)
  grid[7][8] = bit(6)
  grid[8][8] = bit(7)
  grid[8][7] = bit(8)
  for (let i = 9; i < 15; i += 1) grid[8][14 - i] = bit(i)
  // Second copy: bits 0-7 in row 8 from the right edge, bits 8-14 in column 8 above the bottom-left finder.
  for (let i = 0; i < 8; i += 1) grid[8][size - 1 - i] = bit(i)
  for (let i = 8; i < 15; i += 1) grid[size - 15 + i][8] = bit(i)
  grid[size - 8][8] = true
}

function penalty (grid, size) {
  let score = 0
  let dark = 0
  for (let y = 0; y < size; y += 1) {
    let run = 0
    for (let x = 0; x < size; x += 1) {
      const cell = grid[y][x]
      if (cell) dark += 1
      if (x > 0 && cell === grid[y][x - 1]) { run += 1; if (run === 5) score += 3; else if (run > 5) score += 1 } else run = 0
    }
  }
  for (let x = 0; x < size; x += 1) {
    let run = 0
    for (let y = 0; y < size; y += 1) {
      const cell = grid[y][x]
      if (y > 0 && cell === grid[y - 1][x]) { run += 1; if (run === 5) score += 3; else if (run > 5) score += 1 } else run = 0
    }
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const cell = grid[y][x]
      if (cell === grid[y][x + 1] && cell === grid[y + 1][x] && cell === grid[y + 1][x + 1]) score += 3
    }
  }
  const ratio = (dark * 100) / (size * size)
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10
  return score
}

export function toSvg (text, options = {}) {
  const grid = encode(text, options.level ?? 'M')
  const size = grid.length
  const quiet = options.quiet ?? 3
  const scale = options.scale ?? 8
  const total = (size + quiet * 2) * scale
  const parts = []
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!grid[y][x]) continue
      parts.push(`M${(x + quiet) * scale} ${(y + quiet) * scale}h${scale}v${scale}h-${scale}z`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total}" height="${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path fill="#000000" d="${parts.join('')}"/></svg>`
}
