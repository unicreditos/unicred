import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isAllowedMobileOrigin } from '../../lib/mobile/origins'

const prod = { NODE_ENV: 'production' }
const dev = { NODE_ENV: 'development' }

describe('CORS móvil', () => {
  it('en producción permite los dominios propios y las apps nativas', () => {
    assert.equal(isAllowedMobileOrigin('https://www.unicreditos.com', prod), true)
    assert.equal(isAllowedMobileOrigin(null, prod), true)
    assert.equal(isAllowedMobileOrigin('unicreditos://app', prod), true)
  })

  it('en producción rechaza localhost, 127.0.0.1, exp:// y sitios ajenos', () => {
    for (const o of ['http://localhost:3000', 'http://127.0.0.1:8081', 'exp://192.168.0.5:8081', 'https://evil.example', 'http://www.unicreditos.com']) {
      assert.equal(isAllowedMobileOrigin(o, prod), false, o)
    }
  })

  it('en desarrollo permite localhost y exp://', () => {
    assert.equal(isAllowedMobileOrigin('http://localhost:8081', dev), true)
    assert.equal(isAllowedMobileOrigin('exp://192.168.0.5:8081', dev), true)
    assert.equal(isAllowedMobileOrigin('https://evil.example', dev), false)
  })

  it('MOBILE_CORS_ORIGINS agrega orígenes explícitos', () => {
    const env = { ...prod, MOBILE_CORS_ORIGINS: 'https://app.cliente.com, https://otro.com' }
    assert.equal(isAllowedMobileOrigin('https://app.cliente.com', env), true)
    assert.equal(isAllowedMobileOrigin('https://nope.com', env), false)
  })
})
