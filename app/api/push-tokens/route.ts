import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  mobilePushRegister,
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
    const b = body as any; return mobileJson(req, await mobilePushRegister(userId, String(b.token), b.deviceType ? String(b.deviceType) : undefined))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
