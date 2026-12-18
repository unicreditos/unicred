import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  requireMobileAdmin,
  mobileAdminRejectLoan,
} from '@/lib/mobile/ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) {
  return mobileOptions(req)
}

export async function POST(req: Request,{ params }: { params: Promise<Record<string, string>> }) {
  try {
    const userId = await requireMobileUserId(req)
    await requireMobileAdmin(userId, 'credits.reject')
    const body = await req.json().catch(() => ({}))
    const id = String((await params).id); return mobileJson(req, await mobileAdminRejectLoan(userId, id, String((body as any).reason||'')))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
