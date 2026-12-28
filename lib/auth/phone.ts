import { createHash, randomInt } from 'crypto'
import { phoneToE164, toE164 } from '@/lib/phone'

export function normalizeAuthPhone(input: {
  phone?: string | null
  countryCode?: string | null
  localNumber?: string | null
}): string | null {
  const fromParts =
    input.countryCode && input.localNumber
      ? toE164(input.countryCode, input.localNumber)
      : null
  const e164 = phoneToE164(fromParts || input.phone)
  if (!e164 || !/^\+\d{10,15}$/.test(e164)) return null
  if (e164.startsWith('+1') && e164.length !== 12) return null
  return e164
}

export function phoneAccountEmail(phoneE164: string): string {
  return `p${phoneE164.replace(/\D/g, '')}@phone.avanti.app`
}

export function generateOtpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

export function hashOtpCode(phoneE164: string, purpose: string, code: string): string {
  const pepper = process.env.AUTH_OTP_PEPPER || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'avanti-otp'
  return createHash('sha256')
    .update(`${pepper}:${purpose}:${phoneE164}:${code.trim()}`)
    .digest('hex')
}

export function maskPhone(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, '')
  if (digits.length < 4) return 'your phone'
  return `••• ••• ${digits.slice(-4)}`
}
