import { BadRequestException } from '@nestjs/common'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ContractsController } from './contracts.controller'

jest.mock('../prisma/prisma.service', () => ({ PrismaService: jest.fn() }))

describe('ContractsController.uploadDocument', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'contract-upload-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  function makeController() {
    const updateDocumentUrl = jest.fn().mockResolvedValue({ id: 7, documentUrl: '/uploads/contracts/scanned/valid.pdf' })
    const controller = new ContractsController(
      { updateDocumentUrl } as any,
      {} as any,
    )
    return { controller, updateDocumentUrl }
  }

  it('menolak file dengan MIME PDF tetapi magic bytes bukan PDF lalu menghapus file', async () => {
    const { controller, updateDocumentUrl } = makeController()
    const path = join(dir, 'fake.pdf')
    writeFileSync(path, '<html>bukan pdf</html>')

    await expect(
      controller.uploadDocument(7, { path, filename: 'fake.pdf', mimetype: 'application/pdf' } as any),
    ).rejects.toBeInstanceOf(BadRequestException)

    expect(updateDocumentUrl).not.toHaveBeenCalled()
    expect(existsSync(path)).toBe(false)
  })

  it('menerima file PDF valid dan menyimpan URL dokumen', async () => {
    const { controller, updateDocumentUrl } = makeController()
    const path = join(dir, 'valid.pdf')
    writeFileSync(path, Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'))

    await controller.uploadDocument(7, { path, filename: 'valid.pdf', mimetype: 'application/pdf' } as any)

    expect(updateDocumentUrl).toHaveBeenCalledWith(7, '/uploads/contracts/scanned/valid.pdf')
    expect(existsSync(path)).toBe(true)
  })
})
