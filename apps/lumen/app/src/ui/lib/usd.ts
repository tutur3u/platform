export function usd(cost: number, language: string) {
  return new Intl.NumberFormat(language, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(cost);
}
