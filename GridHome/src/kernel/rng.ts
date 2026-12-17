/** Deterministic, seedable RNG.  Never use Math.random in the kernel. */
export class Rng {
  private s: bigint

  constructor(seed: number | string) {
    let h = 1469598103934665603n
    const text = typeof seed === 'number' ? seed.toString() : seed
    for (let i = 0; i < text.length; i++) {
      h ^= BigInt(text.charCodeAt(i))
      h = (h * 1099511628211n) & 0xffffffffffffffffn
    }
    this.s = h || 1n
  }

  /** Mulberry32-style 32-bit output. */
  next(): number {
    this.s = (this.s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn
    return Number((this.s >> 33n) & 0xffffffffn) / 0x100000000
  }

  int(maxExclusive: number): number {
    if (maxExclusive <= 0) return 0
    return Math.floor(this.next() * maxExclusive)
  }

  pick<T>(items: readonly T[]): T | undefined {
    if (!items.length) return undefined
    return items[this.int(items.length)]
  }

  shuffle<T>(items: T[]): T[] {
    const out = items.slice()
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1)
      const a = out[i] as T
      out[i] = out[j] as T
      out[j] = a
    }
    return out
  }
}

/** Stable hash for tie-breaking and run ids. */
export function hashString(value: string): string {
  let h = 1469598103934665603n
  for (let i = 0; i < value.length; i++) {
    h ^= BigInt(value.charCodeAt(i))
    h = (h * 1099511628211n) & 0xffffffffffffffffn
  }
  return h.toString(16).padStart(16, '0')
}

export function orderKey(seed: number, minute: number, personId: string, seq: number): number {
  const h = hashString(`${seed}:${minute}:${personId}:${seq}`)
  return parseInt(h.slice(0, 8), 16)
}
