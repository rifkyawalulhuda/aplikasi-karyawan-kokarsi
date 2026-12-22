import { BadRequestException, ForbiddenException, Controller, Get, Post, Put, Delete, Param, Body, Query, UseGuards, ParseIntPipe, Res, UseInterceptors, UploadedFile, Request } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { FileInterceptor } from '@nestjs/platform-express'
import { diskStorage } from 'multer'
import { join, extname, resolve, normalize, sep } from 'path'
import { readFileSync, unlinkSync } from 'fs'
import { ContractsService, CreateContractDto, UpdateContractDto, RenewContractDto } from './contracts.service'
import { ContractDocumentService } from './contract-document.service'
import { validatePdfBuffer } from '../shared/file-validation.util'
import { ALLOWED_PDF_MIME, UPLOAD_LIMITS } from '../shared/upload-policy'

@UseGuards(AuthGuard('jwt'))
@Controller('contracts')
export class ContractsController {
  constructor(
    private service: ContractsService,
    private contractDocumentService: ContractDocumentService,
  ) {}

  @Get()
  findAll(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('search') search?: string,
  ) {
    return this.service.findAll({
      page: page ? +page : 1,
      limit: limit ? +limit : 10,
      status,
      employeeId: employeeId ? +employeeId : undefined,
      search,
    })
  }

  @Get('summary')
  findSummary() {
    return this.service.findSummary()
  }

  @Get('history/:employeeId')
  findHistoryByEmployee(@Param('employeeId', ParseIntPipe) employeeId: number) {
    return this.service.findHistoryByEmployee(employeeId)
  }

  @Get('expiring')
  getExpiring(@Query('days') days?: string) {
    return this.service.getExpiring(days ? +days : 30)
  }

  @Get('preview-number')
  async previewContractNumber(@Query('startDate') startDate?: string) {
    const ref = startDate ? new Date(startDate) : new Date()
    return { contractNo: await this.service.generateContractNo(ref) }
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @Query('withRenewEligibility') withRenewEligibility?: string,
  ) {
    return this.service.findOne(id, { withRenewEligibility: withRenewEligibility === 'true' })
  }

  @Get(':id/document-preview')
  documentPreview(@Param('id', ParseIntPipe) id: number) {
    return this.contractDocumentService.preview(id)
  }

  @Post(':id/generate-document')
  generateDocument(@Param('id', ParseIntPipe) id: number) {
    return this.contractDocumentService.generate(id)
  }

  @Get(':id/download-pdf')
  async downloadPdf(@Param('id', ParseIntPipe) id: number, @Res() res: any) {
    const { readFileSync, existsSync } = require('fs')

    // Cek apakah PDF sudah pernah di-generate
    const contract = await this.service.findOne(id)
    let target = contract?.generatedPdfUrl ?? null

    // Jika belum ada, generate baru
    if (!target) {
      const result = await this.contractDocumentService.generate(id)
      target = result.generatedPdfUrl
    }

    if (!target) {
      throw new BadRequestException('PDF belum tersedia. Coba generate ulang dokumen kontrak.')
    }

    // target dari DB: '/uploads/contracts/35/file.pdf'
    // Resolve dari process.cwd() (backend/) bukan dari uploadRoot agar tidak duplikat
    const uploadRoot = resolve(process.cwd(), 'uploads')
    const safePath = resolve(process.cwd(), normalize(target).replace(/^[/\\]+/, ''))
    if (!safePath.startsWith(uploadRoot + sep)) {
      throw new ForbiddenException('Akses file tidak diizinkan')
    }

    if (!existsSync(safePath)) {
      // File hilang dari disk — generate ulang
      const result = await this.contractDocumentService.generate(id)
      const newTarget = result.generatedPdfUrl
      if (!newTarget) throw new BadRequestException('Gagal generate PDF.')
      const newSafe = resolve(process.cwd(), normalize(newTarget).replace(/^[/\\]+/, ''))
      if (!existsSync(newSafe)) throw new BadRequestException('File PDF tidak ditemukan di server.')
      const pdfBuffer = readFileSync(newSafe)
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader('Content-Disposition', 'inline; filename="contract.pdf"')
      return res.send(pdfBuffer)
    }

    const pdfBuffer = readFileSync(safePath)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', 'inline; filename="contract.pdf"')
    res.send(pdfBuffer)
  }

  @Post()
  create(@Body() dto: CreateContractDto, @Request() req: any) {
    return this.service.create(dto, { name: req.user?.fullName ?? req.user?.name ?? 'System', role: req.user?.role ?? 'UNKNOWN' })
  }

  @Post(':id/renew')
  renew(@Param('id', ParseIntPipe) id: number, @Body() dto: RenewContractDto) {
    return this.service.renew(id, dto)
  }

  @Put(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateContractDto, @Request() req: any) {
    return this.service.update(id, dto, { name: req.user?.fullName ?? req.user?.name ?? 'System', role: req.user?.role ?? 'UNKNOWN' })
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    if (req.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Hanya ADMIN yang dapat menghapus data kontrak')
    }
    return this.service.remove(id, { name: req.user?.fullName ?? req.user?.name ?? 'System', role: req.user?.role ?? 'UNKNOWN' })
  }

  @Post(':id/document')
  @UseInterceptors(FileInterceptor('document', {
    storage: diskStorage({
      destination: join(process.cwd(), 'uploads', 'contracts', 'scanned'),
      filename: (_req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1e9)
        cb(null, `contract-${unique}${extname(file.originalname)}`)
      },
    }),
    fileFilter: (_req, file, cb) => {
      if (file.mimetype !== ALLOWED_PDF_MIME) {
        return cb(new BadRequestException('Hanya file PDF yang diizinkan'), false)
      }
      cb(null, true)
    },
    limits: { fileSize: UPLOAD_LIMITS.DOCUMENT },
  }))
  async uploadDocument(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('File tidak ditemukan')
    try {
      await validatePdfBuffer(readFileSync(file.path))
    } catch (err) {
      try { unlinkSync(file.path) } catch {}
      throw err
    }
    const documentUrl = `/uploads/contracts/scanned/${file.filename}`
    return this.service.updateDocumentUrl(id, documentUrl)
  }

  /**
   * Hapus dokumen scan tanda tangan.
   *
   * Hanya ADMIN — sama seperti hapus kontrak — karena tindakan ini membuka
   * kembali tanggal/kompensasi yang sebelumnya dikunci oleh dokumen bertanda
   * tangan, dan file scan-nya dihapus permanen.
   */
  @Delete(':id/document')
  clearDocument(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    if (req.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Hanya ADMIN yang dapat menghapus dokumen kontrak')
    }
    return this.service.clearDocument(id, {
      name: req.user?.fullName ?? req.user?.name ?? 'System',
      role: req.user?.role ?? 'UNKNOWN',
    })
  }
}
