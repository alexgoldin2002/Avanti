import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/auth-helpers-nextjs'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'

const WINDOW_LIMITS = {
  signup: { max: 5, windowSeconds: 15 * 60 },
  login: { max: 8, windowSeconds: 15 * 60 },
  otp: { max: 5, windowSeconds: 15 * 60 },
  verify: { max: 10, windowSeconds: 15 * 60 },
  reset: { max: 5, windowSeconds: 15 * 60 },
} as const

export type AuthRateAction = keyof typeof WINDOW_LIMITS

export async function createAuthServerClient() {
  const cookieStore = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options)
          })
        },
      },
    },
  )
}

export function createAuthAnonClient(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
}

export function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || request.headers.get('x-real-ip') || 'unknown'
}

export function requestIsSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin')
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host')
  if (!origin) {
    return process.env.NODE_ENV !== 'production'
  }
  if (!host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

export function honeypotTriggered(body: Record<string, unknown>): boolean {
  const trap = body.website
  return typeof trap === 'string' && trap.trim().length > 0
}

function hashBucket(parts: string[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex')
}

export async function enforceAuthRateLimit(
  action: AuthRateAction,
  request: NextRequest,
  identity: string,
): Promise<boolean> {
  const limits = WINDOW_LIMITS[action]
  const bucket = hashBucket([action, clientIp(request), identity.toLowerCase()])
  const supabase = createAuthAnonClient()
  const { data, error } = await supabase.rpc('check_auth_rate_limit', {
    p_bucket: bucket,
    p_max: limits.max,
    p_window_seconds: limits.windowSeconds,
  })
  if (error) {
    console.error('auth rate limit check failed')
    return true
  }
  return data !== false
}

export function authError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status })
}

export function authOk(payload: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: true, ...payload })
}

export async function readJsonBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null
    return body as Record<string, unknown>
  } catch {
    return null
  }
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function isPhoneProviderDisabled(message: string | undefined): boolean {
  const text = (message || '').toLowerCase()
  return text.includes('phone') && (text.includes('disabled') || text.includes('unsupported') || text.includes('provider'))
}

export async function sleep(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms))
}
