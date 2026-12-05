import type { Random } from './random';

/**
 * Every person and organisation name is synthesized from syllables. Nothing is
 * drawn from a list of real companies. Operators can add a private denylist of
 * tokens (kept outside the repository) so no generated name resembles a real
 * party; the generator re-rolls any name that contains a denylisted token.
 */
const latinOnsets = [
  'b',
  'c',
  'd',
  'f',
  'g',
  'k',
  'l',
  'm',
  'n',
  'p',
  'r',
  's',
  't',
  'v',
  'z',
  'br',
  'cl',
  'dr',
  'tr',
  'st',
];
const latinVowels = ['a', 'e', 'i', 'o', 'u', 'ai', 'ea', 'io', 'ou'];
const latinCodas = ['', '', 'n', 'r', 'l', 's', 'x', 'nd', 'rt'];
const vietSyllables = [
  'An',
  'Bảo',
  'Bình',
  'Cát',
  'Đan',
  'Gia',
  'Hà',
  'Hải',
  'Hòa',
  'Khải',
  'Lam',
  'Linh',
  'Minh',
  'Ngân',
  'Phong',
  'Phú',
  'Quế',
  'Sơn',
  'Tâm',
  'Thịnh',
  'Trúc',
  'Tường',
  'Vân',
  'Việt',
  'Xuân',
  'Yên',
];
const familyNames = [
  'Nguyễn',
  'Trần',
  'Lê',
  'Phạm',
  'Hoàng',
  'Vũ',
  'Đặng',
  'Bùi',
  'Đỗ',
  'Hồ',
  'Ngô',
  'Dương',
];
const middleNames = [
  'Văn',
  'Thị',
  'Minh',
  'Ngọc',
  'Quang',
  'Thanh',
  'Hữu',
  'Gia',
];
const westernGiven = [
  'Ardel',
  'Briony',
  'Caius',
  'Delphine',
  'Emrys',
  'Fenna',
  'Galen',
  'Isolde',
  'Jory',
  'Liesl',
  'Mireille',
  'Oren',
  'Perrin',
  'Rhosyn',
  'Talia',
  'Wren',
];
const orgSuffixesEn = [
  'Holdings',
  'Trading',
  'Capital',
  'Logistics',
  'Advisory',
  'Partners',
  'Industries',
  'Fintech',
];
const orgPrefixesVi = ['Công ty TNHH', 'Công ty Cổ phần', 'Tập đoàn'];
const bankWords = ['Bank', 'Savings Bank', 'Commercial Bank', 'Credit Union'];

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function latinWord(random: Random, syllables: number): string {
  let word = '';
  for (let index = 0; index < syllables; index++) {
    word += random.pick(latinOnsets) + random.pick(latinVowels);
  }
  return capitalize(word + random.pick(latinCodas));
}

export class NameFactory {
  private readonly used = new Set<string>();
  private readonly denied: readonly string[];

  constructor(
    private readonly random: Random,
    denylist: readonly string[] = []
  ) {
    this.denied = denylist
      .map((token) => token.trim().toLocaleLowerCase('vi'))
      .filter((token) => token.length >= 3);
  }

  allowed(name: string): boolean {
    const folded = name.toLocaleLowerCase('vi');
    return !this.denied.some((token) => folded.includes(token));
  }

  private unique(make: () => string): string {
    for (let attempt = 0; attempt < 64; attempt++) {
      const name = make();
      if (!this.used.has(name) && this.allowed(name)) {
        this.used.add(name);
        return name;
      }
    }
    throw new Error('Could not synthesize a unique permitted name');
  }

  person(): string {
    return this.unique(() =>
      this.random.chance(0.7)
        ? `${this.random.pick(familyNames)} ${this.random.pick(middleNames)} ${this.random.pick(vietSyllables)}`
        : `${this.random.pick(westernGiven)} ${latinWord(this.random, 2)}`
    );
  }

  organisation(): string {
    return this.unique(() =>
      this.random.chance(0.5)
        ? `${latinWord(this.random, 2)} ${this.random.pick(orgSuffixesEn)}`
        : `${this.random.pick(orgPrefixesVi)} ${this.random.pick(vietSyllables)} ${this.random.pick(vietSyllables)}`
    );
  }

  bank(): string {
    return this.unique(
      () => `${latinWord(this.random, 2)} ${this.random.pick(bankWords)}`
    );
  }

  code(prefix: string, digits: number): string {
    return this.unique(() => {
      let value = prefix;
      for (let index = 0; index < digits; index++)
        value += String(this.random.int(0, 9));
      return value;
    });
  }
}
