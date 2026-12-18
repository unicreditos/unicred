import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkMobileUpload, MOBILE_UPLOAD_MAX_BYTES, sniffUploadMime } from '../../lib/mobile/upload-check'

const b64 = (bytes: number[], pad = 0) => Buffer.from([...bytes, ...new Array(pad).fill(0)]).toString('base64')
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10]
const WEBP = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]

describe('subidas móviles: validación por contenido', () => {
  it('acepta archivos cuyo contenido coincide con el tipo declarado', () => {
    assert.equal(checkMobileUpload('application/pdf', b64(PDF)).ok, true)
    assert.equal(checkMobileUpload('image/png', b64(PNG)).ok, true)
    assert.equal(checkMobileUpload('image/jpeg', b64(JPG)).ok, true)
    assert.equal(checkMobileUpload('image/webp', b64(WEBP)).ok, true)
  })

  it('tolera parámetros del encabezado y el alias image/jpg', () => {
    assert.equal(checkMobileUpload('image/png; charset=binary', b64(PNG)).ok, true)
    assert.equal(checkMobileUpload('image/jpg', b64(JPG)).ok, true)
  })

  it('rechaza un ejecutable, HTML o SVG disfrazados de PDF/imagen', () => {
    const exe = b64([0x4d, 0x5a, 0x90, 0x00, 0x03, 0, 0, 0])
    const html = Buffer.from('<html><script>alert(1)</script></html>').toString('base64')
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>').toString('base64')
    for (const [mime, data] of [['application/pdf', exe], ['image/png', html], ['image/jpeg', svg]] as const) {
      const r = checkMobileUpload(mime, data)
      assert.equal(r.ok, false, mime)
    }
  })

  it('rechaza tipo declarado distinto del real', () => {
    assert.equal(checkMobileUpload('image/png', b64(PDF)).ok, false)
    assert.equal(checkMobileUpload('application/pdf', b64(JPG)).ok, false)
  })

  it('rechaza tipos no permitidos, base64 inválido y archivos vacíos', () => {
    assert.equal(checkMobileUpload('image/svg+xml', b64(PNG)).ok, false)
    assert.equal(checkMobileUpload('text/html', b64(PDF)).ok, false)
    assert.equal(checkMobileUpload('application/pdf', 'no es base64!!').ok, false)
    assert.equal(checkMobileUpload('application/pdf', '').ok, false)
  })

  it('rechaza lo que supera el tope decodificado', () => {
    const big = Buffer.concat([Buffer.from(PDF), Buffer.alloc(MOBILE_UPLOAD_MAX_BYTES + 10)]).toString('base64')
    assert.equal(checkMobileUpload('application/pdf', big).ok, false)
  })

  it('sniffUploadMime no confunde un RIFF que no es WEBP', () => {
    assert.equal(sniffUploadMime(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])), null)
  })
})
