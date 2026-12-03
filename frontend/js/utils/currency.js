// ─── Career OS: Pure Currency Metadata & Formatting ───
export const CURRENCY_META = {
  INR: { symbol: '₹', code: 'INR', label: 'INR (₹ / LPA)', locale: 'en-IN' },
  USD: { symbol: '$', code: 'USD', label: 'USD ($)', locale: 'en-US' },
  GBP: { symbol: '£', code: 'GBP', label: 'GBP (£)', locale: 'en-GB' },
  EUR: { symbol: '€', code: 'EUR', label: 'EUR (€)', locale: 'en-IE' },
};

export function formatMoney(amount, currency = 'INR') {
  const meta = CURRENCY_META[currency] || CURRENCY_META.USD;
  const rounded = Math.round(Number(amount) || 0);
  const formatted = rounded.toLocaleString(meta.locale);
  if (currency === 'INR') {
    const lpa = (rounded / 100_000).toFixed(1);
    return `${meta.symbol}${formatted} (${lpa} LPA)`;
  }
  return `${meta.symbol}${formatted}`;
}
