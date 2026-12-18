import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileToDbProof } from '../../lib/proof-storage'

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20)])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)])
const file = (bytes: Buffer, name: string, type: string) => new File([new Uint8Array(bytes)], name, { type })

describe('comprobantes de pago: contenido real', () => {
  it('acepta un PDF y una imagen cuyo contenido coincide con el tipo', async () => {
    assert.match((await fileToDbProof(file(PDF, 'c.pdf', 'application/pdf'))).dataUrl, /^data:application\/pdf;base64,/)
    assert.match((await fileToDbProof(file(PNG, 'c.png', 'image/png'))).dataUrl, /^data:image\/png;base64,/)
  })

  it('rechaza HTML o SVG disfrazados y tipos cruzados', async () => {
    const html = Buffer.from('<html><script>alert(1)</script>' + ' '.repeat(100))
    await assert.rejects(fileToDbProof(file(html, 'x.png', 'image/png')), /no coincide/)
    await assert.rejects(fileToDbProof(file(PNG, 'x.pdf', 'application/pdf')), /no coincide/)
  })
})
