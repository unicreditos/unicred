import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  mobileWalletPayInstallments,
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
    const ids = Array.isArray((body as any).installmentIds) ? (body as any).installmentIds.map(String) : []; return mobileJson(req, await mobileWalletPayInstallments(userId, ids))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
