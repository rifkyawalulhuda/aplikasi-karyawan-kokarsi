import { BadRequestException } from '@nestjs/common'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { SpaceCardsController } from './space-cards.controller'

jest.mock('../prisma/prisma.service', () => ({ PrismaService: jest.fn() }))

describe('SpaceCardsController.addAttachment', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'space-attachment-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  function makeController() {
    const addAttachmentFile = jest.fn().mockResolvedValue({ id: 1, type: 'FILE' })
    const controller = new SpaceCardsController(
      { addAttachmentFile } as any,
      {} as any,
    )
    return { controller, addAttachmentFile }
  }

  it('menolak file dengan MIME gambar tetapi isi bukan gambar/PDF lalu menghapus file', async () => {
    const { controller, addAttachmentFile } = makeController()
    const path = join(dir, 'fake.png')
    writeFileSync(path, '<script>alert(1)</script>')

    await expect(
      controller.addAttachment(1, 2, { path, filename: 'fake.png', mimetype: 'image/png' } as any, {}, { user: { sub: 1, fullName: 'User' } }),
    ).rejects.toBeInstanceOf(BadRequestException)

    expect(addAttachmentFile).not.toHaveBeenCalled()
    expect(existsSync(path)).toBe(false)
  })

  it('menerima PDF valid dan menyimpan lampiran', async () => {
    const { controller, addAttachmentFile } = makeController()
    const path = join(dir, 'valid.pdf')
    writeFileSync(path, Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'))

    await controller.addAttachment(1, 2, { path, filename: 'valid.pdf', mimetype: 'application/pdf' } as any, {}, { user: { sub: 1, fullName: 'User' } })

    expect(addAttachmentFile).toHaveBeenCalledWith(
      1,
      2,
      expect.objectContaining({ filename: 'valid.pdf', mimetype: 'application/pdf' }),
      1,
      'User',
    )
    expect(existsSync(path)).toBe(true)
  })
})
