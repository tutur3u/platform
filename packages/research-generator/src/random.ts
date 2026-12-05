/**
 * Deterministic pseudo-random source. The same version, scenario and seed always
 * produce the same sequence on every runtime, so generated files are byte-stable.
 */
export interface Random {
  /** Uniform float in [0, 1). */
  next(): number;
  int(minInclusive: number, maxInclusive: number): number;
  pick<T>(values: readonly T[]): T;
  chance(probability: number): boolean;
  shuffle<T>(values: readonly T[]): T[];
  /** Derives an independent stream so adding draws in one area cannot shift another. */
  fork(label: string): Random;
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function seedWords(label: string): [number, number, number, number] {
  return [
    fnv1a(`a:${label}`),
    fnv1a(`b:${label}`),
    fnv1a(`c:${label}`),
    fnv1a(`d:${label}`),
  ];
}

class Sfc32 implements Random {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(private readonly label: string) {
    [this.a, this.b, this.c, this.d] = seedWords(label);
    for (let index = 0; index < 12; index++) this.next();
  }

  next(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  int(minInclusive: number, maxInclusive: number): number {
    return (
      minInclusive + Math.floor(this.next() * (maxInclusive - minInclusive + 1))
    );
  }

  pick<T>(values: readonly T[]): T {
    if (values.length === 0)
      throw new RangeError('Cannot pick from an empty list');
    return values[Math.floor(this.next() * values.length)] as T;
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  shuffle<T>(values: readonly T[]): T[] {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index--) {
      const swap = Math.floor(this.next() * (index + 1));
      [result[index], result[swap]] = [result[swap] as T, result[index] as T];
    }
    return result;
  }

  fork(label: string): Random {
    return new Sfc32(`${this.label}/${label}`);
  }
}

export function createRandom(label: string): Random {
  return new Sfc32(label);
}
