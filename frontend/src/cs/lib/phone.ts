export function waNumber(phone: string): string {
  let digits = phone.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = '62' + digits.slice(1)
  return digits
}

export function waLink(phone: string): string {
  return `https://wa.me/${waNumber(phone)}`
}

// FairTrack Lead stores phones as 62xxxx; this app keeps them as the warehouse file wrote them, so
// one person can be 0812... here and 62812... in a Lead file. Compare on this key.
export function phoneKey(phone: string): string {
  const digits = waNumber(phone)
  return digits.startsWith('8') ? '62' + digits : digits
}

export function phoneVariants(phone: string): string[] {
  const key = phoneKey(phone)
  const rest = key.startsWith('62') ? key.slice(2) : key
  return Array.from(new Set([phone, key, '0' + rest, '+' + key, rest]))
}
