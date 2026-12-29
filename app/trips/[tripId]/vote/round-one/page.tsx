'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import SubpageShell from '../../../../components/SubpageShell'
import SuitcaseLoader from '../../../../components/SuitcaseLoader'
import RoundOneVoting from '@/components/voting/RoundOneVoting'
import PhaseBanner from '@/components/trip-phases/PhaseBanner'
import PhaseLockedScreen from '@/components/trip-phases/PhaseLockedScreen'
import { useTripPhase } from '@/lib/trip-phases/useTripPhase'
import { fetchVotingState, submitRoundOneVotes } from '@/lib/voting/client-api'
import {
  fetchGroupRules,
  vetoDestination,
  voteRuleTitle,
  type GroupRulesState,
} from '@/lib/voting/group-rules'
import type { DestinationAnalysisRow } from '@/lib/voting/types'
import DangerConfirmModal from '../../../../components/DangerConfirmModal'

function vetoLine(rules: GroupRulesState): string {
  if (rules.rule === 'majority') return 'Most votes wins, with no vetoes.'
  if (rules.canVeto) {
    return rules.rule === 'everyone'
      ? 'If you wouldn’t go somewhere, take it off the list before you send your ranking. It’s private.'
      : 'You have one veto. Use it before you send your ranking, if you want to. It’s private.'
  }
  if (rules.rule === 'majority_veto' && rules.vetoesUsed > 0) return 'You’ve used your veto. Only you can see that.'
  if (rules.placesLeft <= 2) return 'Only two places are left, so they both stay.'
  return 'Places can only come off the list before you send your ranking.'
}

export default function RoundOneVotePage() {
  const { tripId } = useParams() as { tripId: string }
  const router = useRouter()
  const { phase, loading: phaseLoading, isOrganizer, canEdit, canView, isViewOnly, reload: reloadPhase } =
    useTripPhase(tripId, 'round_one')
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchVotingState>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [rules, setRules] = useState<GroupRulesState | null>(null)
  const [vetoTarget, setVetoTarget] = useState<DestinationAnalysisRow | null>(null)
  const [vetoing, setVetoing] = useState(false)
  const [notice, setNotice] = useState('')

  // `quiet` refreshes the list without the loading screen, so an unsent ranking isn't lost.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const [json, groupRules] = await Promise.all([fetchVotingState(tripId), fetchGroupRules(tripId)])
      setData(json)
      setRules(groupRules)
      setError(null)
      if (json.trip.voting_round === 2) {
        router.replace(`/trips/${tripId}/vote/round-two`)
        return
      }
    } catch (e) {
      if (quiet) return
      setData(null)
      setError(e instanceof Error ? e.message : 'Failed to load voting')
    } finally {
      setLoading(false)
    }
  }, [tripId, router])

  useEffect(() => {
    void load()
  }, [load])

  const handleVeto = async () => {
    if (!vetoTarget) return
    setVetoing(true)
    setNotice('')
    try {
      await vetoDestination(vetoTarget.id)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'That didn’t go through. Try again.')
    }
    await load(true)
    setVetoTarget(null)
    setVetoing(false)
  }

  const handleSubmit = async (votes: Array<{ destinationAnalysisId: string; rank: number }>) => {
    if (!canEdit) return
    setSubmitting(true)
    setNotice('')
    try {
      const result = await submitRoundOneVotes(tripId, votes)
      await Promise.all([load(), reloadPhase()])
      if (result.advanced) router.push(`/trips/${tripId}/vote/round-two`)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Failed to submit')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      await load(true)
    } finally {
      setSubmitting(false)
    }
  }

  if (loading || phaseLoading) return <SuitcaseLoader message="Loading Round 1" />

  if (error && !data) {
    return (
      <SubpageShell backHref={`/trips/${tripId}`} title="Round 1">
        <div className="avanti-box border border-red-200 bg-red-50 px-6 py-10 text-center">
          <p className="font-serif text-xl mb-2">Could not load voting</p>
          <p className="text-sm text-muted-foreground mb-6">{error}</p>
          <button type="button" onClick={() => void load()} className="avanti-btn">Try again →</button>
        </div>
      </SubpageShell>
    )
  }

  if (phase && data?.trip.voting_round == null) {
    return (
      <SubpageShell backHref={`/trips/${tripId}`} backLabel="Trip" title="Round 1 — Rank">
        <PhaseBanner tripId={tripId} phase={phase} isOrganizer={isOrganizer} onUpdated={() => void reloadPhase()} />
        <PhaseLockedScreen phase={phase} backHref={`/trips/${tripId}`} />
      </SubpageShell>
    )
  }

  if (phase && !canView) {
    return (
      <SubpageShell backHref={`/trips/${tripId}`} title="Round 1 — Rank">
        {phase && <PhaseBanner tripId={tripId} phase={phase} isOrganizer={isOrganizer} onUpdated={() => void reloadPhase()} />}
        <PhaseLockedScreen phase={phase} backHref={`/trips/${tripId}`} />
      </SubpageShell>
    )
  }

  return (
    <SubpageShell
      backHref={`/trips/${tripId}`}
      backLabel="Trip"
      eyebrow={data?.trip.name}
      title="Round 1 — Rank choices"
      maxWidth="max-w-6xl"
    >
      {phase && (
        <PhaseBanner
          tripId={tripId}
          phase={phase}
          isOrganizer={isOrganizer}
          onUpdated={() => void reloadPhase()}
          hideTitle
        />
      )}
      {isViewOnly && (
        <div className="avanti-box border border-border bg-secondary/30 px-4 py-3 mb-6 text-sm text-muted-foreground">
          View only — your rankings are submitted. You can review but not change them.
        </div>
      )}
      {notice && (
        <div role="alert" className="avanti-box border border-destructive/40 bg-card px-5 py-4 mb-4 text-sm text-foreground">
          {notice}
        </div>
      )}
      {rules && data?.trip.voting_round === 1 && (
        <div className="avanti-box border border-border bg-card px-5 py-4 mb-4">
          <p className="eyebrow text-muted-foreground m-0 mb-1">How your group decides</p>
          <p className="font-serif text-xl text-foreground m-0">{voteRuleTitle(rules.rule)}</p>
          <p className="text-sm text-muted-foreground m-0 mt-1 leading-relaxed">{vetoLine(rules)}</p>
          {rules.offTheList.length > 0 && (
            <p className="text-sm text-foreground m-0 mt-3">Off the list: {rules.offTheList.join('; ')}</p>
          )}
        </div>
      )}
      {data && (
        <>
          {data.traveler?.round_one_submitted && !isViewOnly ? (
            <div className="avanti-box border border-forest-deep/25 bg-forest-pale px-6 py-10 text-center max-w-xl mx-auto">
              <p className="font-serif text-2xl text-forest-deep mb-3">Your rankings are in ✓</p>
              {data.roundOneStatus && data.roundOneStatus.submitted < data.roundOneStatus.eligible ? (
                <p className="text-sm text-muted-foreground mb-6">
                  {data.roundOneStatus.submitted} of {data.roundOneStatus.eligible} travelers have submitted.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground mb-6">Opening Round 2…</p>
              )}
              <button type="button" onClick={() => router.push(`/trips/${tripId}/vote/round-two`)} className="avanti-btn avanti-btn-primary">
                Go to Round 2 →
              </button>
            </div>
          ) : (
            <RoundOneVoting
              tripId={tripId}
              destinations={data.roundOneDestinations}
              initialRanks={data.roundOneRanks}
              submitting={submitting}
              readOnly={!canEdit}
              onSubmit={handleSubmit}
              onVeto={rules?.canVeto ? setVetoTarget : undefined}
            />
          )}
        </>
      )}
      {vetoTarget && rules && (
        <DangerConfirmModal
          eyebrow="Private"
          steps={[
            {
              title: `Take ${vetoTarget.destination_name} off the list?`,
              body: (
                <p className="m-0">
                  {rules.rule === 'everyone' ? '' : 'You only get one veto. '}
                  You can’t undo this. The group will see that the place is gone, but not who did it.
                </p>
              ),
              confirmLabel: 'Take it off',
            },
          ]}
          stepIndex={0}
          onCancel={() => setVetoTarget(null)}
          onContinue={() => void handleVeto()}
          processing={vetoing}
        />
      )}
    </SubpageShell>
  )
}
