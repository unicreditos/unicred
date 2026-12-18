import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  mobileWalletTransfer,
} from '@/lib/mobile/ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) {
  return mobileOptions(req)
}

export async function POST(req: Request) {
  try {
    const userId = await requireMobileUserId(req)
    
    const body = await req.json().catch(() => ({}))
    const b = body as any; return mobileJson(req, await mobileWalletTransfer(userId, Number(b.amount), String(b.destination), b.concept ? String(b.concept) : undefined))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
