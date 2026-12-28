'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import Footer from '../components/Footer'
import AuthForm from '../components/AuthForm'
import { resolvePostAuthPath } from '@/lib/preview-trip-storage'
import { syncUserPhoneToProfile } from '@/lib/auth/sync-user-phone'

function AuthPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const initialMode = searchParams.get('mode') === 'signin' ? 'signin' : 'signup'
  const nextParam = searchParams.get('next')
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>(initialMode)
  const oauthError = searchParams.get('error')
  const error = oauthError ? decodeURIComponent(oauthError) : ''

  useEffect(() => {
    const checkSession = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('profile_complete')
        .eq('user_id', session.user.id)
        .maybeSingle()
      router.replace(resolvePostAuthPath(Boolean(profile?.profile_complete), nextParam))
    }
    void checkSession()
  }, [router, nextParam])

  const finishAuth = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.refresh()
      const refreshed = await supabase.auth.getUser()
      if (!refreshed.data.user) return
    }
    const current = (await supabase.auth.getUser()).data.user
    if (!current) return
    const phone = current.phone || (typeof current.user_metadata?.phone === 'string' ? current.user_metadata.phone : null)
    if (phone) await syncUserPhoneToProfile(current.id, phone)
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('profile_complete')
      .eq('user_id', current.id)
      .maybeSingle()
    router.push(resolvePostAuthPath(Boolean(profile?.profile_complete), nextParam))
  }

  return (
    <div className="min-h-screen bg-forest-deep text-cream flex flex-col">
      <header className="px-6 md:px-10 py-6">
        <div className="max-w-md mx-auto flex items-center justify-between">
          <Link href="/" className="font-serif tracking-[0.45em] text-cream text-lg">
            AVANTI
          </Link>
          <Link href="/#try-it" className="eyebrow text-cream/70 hover:text-cream transition">
            Try it first
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md bg-cream text-forest-deep p-8 md:p-10 shadow-2xl">
          <div className="text-center mb-8">
            <p className="font-serif tracking-[0.45em] text-forest-deep text-lg">AVANTI</p>
            <p className="eyebrow text-forest/80 mt-4">
              {authMode === 'signup' ? 'Create your account' : 'Welcome back'}
            </p>
            <p className="text-sm text-muted-foreground mt-3 leading-relaxed">
              {authMode === 'signup'
                ? 'Use your phone number and a password. We’ll text a code to confirm it’s you.'
                : 'Sign in with your phone number and password to get back to your trips.'}
            </p>
          </div>

          {error && (
            <p className="text-sm text-center text-destructive mb-4">{error}</p>
          )}

          <AuthForm
            key={authMode}
            mode={authMode}
            nextPath={nextParam}
            onModeChange={setAuthMode}
            onSuccess={finishAuth}
          />
        </div>
      </main>

      <Footer variant="marketing" />
    </div>
  )
}

export default function AuthPage() {
  return (
    <Suspense fallback={null}>
      <AuthPageContent />
    </Suspense>
  )
}
