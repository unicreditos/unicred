export type DisbursementState =
  | 'pending'
  | 'queued'
  | 'processing'
  | 'failed'
  | 'credited'
  | 'completed'
  | 'cancelled'

export const DISBURSEMENT_CREDITABLE_STATES = ['pending', 'queued', 'processing'] as const
export const DISBURSEMENT_FAILABLE_STATES = ['pending', 'queued', 'processing'] as const
export const DISBURSEMENT_CANCELLABLE_STATES = ['pending', 'queued', 'processing', 'failed'] as const
export const DISBURSEMENT_RETRYABLE_STATES = ['failed'] as const
export const DISBURSEMENT_REOPENABLE_STATES = ['pending', 'queued', 'processing', 'cancelled'] as const

const transitions: Record<DisbursementState, readonly DisbursementState[]> = {
  pending: ['processing', 'credited', 'failed', 'cancelled'],
  queued: ['processing', 'credited', 'failed', 'cancelled'],
  processing: ['credited', 'failed', 'cancelled'],
  failed: ['pending', 'cancelled'],
  credited: [],
  completed: [],
  cancelled: ['failed'],
}

export function canTransitionDisbursement(from: string, to: DisbursementState): boolean {
  return (transitions[from as DisbursementState] ?? []).includes(to)
}
