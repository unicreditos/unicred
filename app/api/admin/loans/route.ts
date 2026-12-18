import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  requireMobileAdmin,
  mobileAdminLoans,
} from '@/lib/mobile/ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) {
  return mobileOptions(req)
}

export async function GET(req: Request) {
  try {
    const userId = await requireMobileUserId(req)
    await requireMobileAdmin(userId, 'credits.read')
    const u = new URL(req.url); return mobileJson(req, await mobileAdminLoans(u.searchParams.get('status')||undefined, Number(u.searchParams.get('page')||1), Number(u.searchParams.get('limit')||50)))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
