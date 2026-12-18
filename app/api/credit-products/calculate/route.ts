import { mobileJson, mobileErrorJson, mobileOptions } from '@/lib/mobile/cors'
import {
  mobileCalculateCredit,
} from '@/lib/mobile/ops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) {
  return mobileOptions(req)
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}))
    return mobileJson(req, await mobileCalculateCredit(body as any))
  } catch (err) {
    return mobileErrorJson(req, err)
  }
}
