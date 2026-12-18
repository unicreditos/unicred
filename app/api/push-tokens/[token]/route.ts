import { requireMobileUserId } from '@/lib/mobile/auth'
import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  mobilePushDelete,
} from '@/lib/mobile/ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) {
  return mobileOptions(req)
}

export async function DELETE(req: Request,{ params }: { params: Promise<Record<string, string>> }) {
  try {
    const userId = await requireMobileUserId(req)
    const token = decodeURIComponent(String((await params).token)); return mobileJson(req, await mobilePushDelete(userId, token))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
