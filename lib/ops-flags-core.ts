/** Núcleo puro de los interruptores operativos (sin base de datos): lo usan el servidor y las pruebas. */
export type ContingencyFlag = 'identity' | 'bank'
export type Contingency = { identity: boolean; bank: boolean }
export type ContingencyState = Contingency & { forcedByEnv: Contingency }

export const CONTINGENCY_KEY: Record<ContingencyFlag, string> = { identity: 'contingency.identity', bank: 'contingency.bank' }
export const CONTINGENCY_LABEL: Record<ContingencyFlag, string> = {
  identity: 'Identidad (Didit)',
  bank: 'Cuentas bancarias (ArgenAPI)',
}

export function isContingencyFlag(v: unknown): v is ContingencyFlag {
  return v === 'identity' || v === 'bank'
}

/** VERIFICATION_CONTINGENCY="identity,bank" fuerza la contingencia desde el entorno (interruptor de emergencia sin base). */
export function contingencyFromEnv(env: Record<string, string | undefined> = process.env): Contingency {
  const parts = String(env.VERIFICATION_CONTINGENCY ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean)
  const all = parts.includes('all') || parts.includes('todo')
  return { identity: all || parts.includes('identity'), bank: all || parts.includes('bank') }
}

/** La contingencia está activa si la fuerza el entorno o si un operador la encendió. */
export function mergeContingency(envState: Contingency, rows: Array<{ key: string; value: string }>): ContingencyState {
  const on = (flag: ContingencyFlag) => rows.some((r) => r.key === CONTINGENCY_KEY[flag] && r.value === 'on')
  return {
    identity: envState.identity || on('identity'),
    bank: envState.bank || on('bank'),
    forcedByEnv: envState,
  }
}
