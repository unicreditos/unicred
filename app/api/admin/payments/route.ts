import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  requireMobileAdmin,
  mobileAdminPayments,
} from '@/lib/mobile/ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) {
  return mobileOptions(req)
}

export async function GET(req: Request) {
  try {
    const userId = await requireMobileUserId(req)
    await requireMobileAdmin(userId, 'payments.read')
    const u = new URL(req.url); return mobileJson(req, await mobileAdminPayments(Number(u.searchParams.get('page')||1), Number(u.searchParams.get('limit')||50)))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
