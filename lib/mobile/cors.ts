import { NextResponse } from 'next/server'
import { mobileErrorPayload } from '@/lib/mobile/errors'
import { isAllowedMobileOrigin } from '@/lib/mobile/origins'

export function mobileCorsHeaders(req: Request): HeadersInit {
  const origin = req.headers.get('origin')
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-Requested-With',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
  if (origin && isAllowedMobileOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Credentials'] = 'true'
  } else if (!origin) {
    headers['Access-Control-Allow-Origin'] = '*'
  }
  return headers
}

export function withMobileCors(req: Request, res: NextResponse) {
  const cors = mobileCorsHeaders(req)
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
  return res
}

export function mobileJson(req: Request, body: unknown, init?: { status?: number }) {
  return withMobileCors(req, NextResponse.json(body, { status: init?.status ?? 200 }))
}

export function mobileOptions(req: Request) {
  return withMobileCors(req, new NextResponse(null, { status: 204 }))
}

/** Respuesta de error sin detalles internos (ver lib/mobile/errors.ts). */
export function mobileErrorJson(req: Request, err: unknown) {
  const { message, status } = mobileErrorPayload(err)
  return mobileJson(req, { message }, { status })
}
