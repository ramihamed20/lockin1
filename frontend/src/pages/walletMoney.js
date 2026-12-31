export function normalizeWalletDigits(text) {
  return text.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

export function walletMillimes(text) {
  const normalized = normalizeWalletDigits(text).replace("٫", ".");
  if (!/^[0-9]{1,6}(?:\.[0-9]{1,3})?$/.test(normalized)) return 0n;
  const [whole, fraction = ""] = normalized.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}

export function walletAmount(value, ar) {
  const amount = BigInt(value);
  const whole = new Intl.NumberFormat(ar ? "ar-LY-u-nu-latn" : "en-LY").format(amount / 1000n);
  const fraction = String(amount % 1000n).padStart(3, "0");
  return whole + "." + fraction + (ar ? " د.ل" : " LYD");
}

export function subscriptionAmount(value, ar) {
  const raw = BigInt(value ?? 0);
  const negative = raw < 0n;
  const amount = negative ? -raw : raw;
  const whole = new Intl.NumberFormat(ar ? "ar-LY-u-nu-latn" : "en-LY").format(amount / 1000n);
  const remainder = amount % 1000n;
  const fraction = remainder === 0n ? "" : "." + String(remainder).padStart(3, "0").replace(/0+$/, "");
  return (negative ? "−" : "") + whole + fraction + (ar ? " د.ل" : " LYD");
}

