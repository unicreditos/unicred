import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  mobileWalletTopup,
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
    return mobileJson(req, await mobileWalletTopup(userId, Number((body as any).amount)))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
