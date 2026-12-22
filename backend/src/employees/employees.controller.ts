import { Controller, Get, Post, Put, Delete, Param, Body, Query, UseGuards, ParseIntPipe, UploadedFile, UseInterceptors, BadRequestException, ForbiddenException, Request, Res } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { FileInterceptor } from '@nestjs/platform-express'
import { diskStorage } from 'multer'
import { extname, join } from 'path'
import { EmployeesService, CreateEmployeeDto, UpdateEmployeeDto, OffboardingDto, BulkUpdateBankRowDto } from './employees.service'
import { validateImageBuffer } from '../shared/file-validation.util'
import { UPLOAD_LIMITS } from '../shared/upload-policy'

@UseGuards(AuthGuard('jwt'))
@Controller('employees')
export class EmployeesController {
  constructor(private service: EmployeesService) {}

  @Get()
  findAll(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('employmentStatus') employmentStatus?: string,
    @Query('includeContracts') includeContracts?: string,
  ) {
    return this.service.findAll({
      page: page ? +page : 1,
      limit: limit ? +limit : 10,
      search,
      employmentStatus,
      includeContracts: includeContracts === 'true',
    })
  }

  @Get('dashboard-stats')
  getDashboardStats() {
    return this.service.getDashboardStats()
  }

  @Get('import-template')
  async getImportTemplate(@Res() res: any) {
    const buffer = await this.service.generateImportTemplate()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="template-import-karyawan.xlsx"')
    res.send(buffer)
  }

  /** Template Excel ringkas untuk update massal Data Bank karyawan yang sudah ada. */
  @Get('bank-update-template')
  async getBankUpdateTemplate(@Res() res: any) {
    const buffer = await this.service.generateBankUpdateTemplate()
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="template-update-bank-karyawan.xlsx"')
    res.send(buffer)
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOne(id)
  }

  @Post()
  create(@Body() dto: CreateEmployeeDto, @Request() req: any) {
    return this.service.create(dto, { name: req.user?.fullName ?? req.user?.name ?? 'System', role: req.user?.role ?? 'UNKNOWN' })
  }

  @Post('bulk-import')
  bulkCreate(@Body() body: { employees: CreateEmployeeDto[] }) {
    if (!Array.isArray(body?.employees)) {
      throw new BadRequestException('Field "employees" harus berupa array')
    }
    if (body.employees.length === 0) {
      throw new BadRequestException('Array employees tidak boleh kosong')
    }
    if (body.employees.length > 500) {
      throw new BadRequestException('Maksimal 500 karyawan per import')
    }
    return this.service.bulkCreate(body.employees)
  }

  /**
   * Update massal Data Bank (bank + no. rekening) karyawan yang sudah ada,
   * dicocokkan per No. Induk Karyawan. Hanya menyentuh kolom bank/rekening.
   */
  @Post('bulk-update-bank')
  bulkUpdateBank(@Body() body: { employees: BulkUpdateBankRowDto[] }, @Request() req: any) {
    if (req.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Hanya ADMIN yang dapat melakukan update massal data bank')
    }
    if (!Array.isArray(body?.employees)) {
      throw new BadRequestException('Field "employees" harus berupa array')
    }
    if (body.employees.length === 0) {
      throw new BadRequestException('Array employees tidak boleh kosong')
    }
    if (body.employees.length > 500) {
      throw new BadRequestException('Maksimal 500 karyawan per update')
    }
    return this.service.bulkUpdateBank(body.employees)
  }

  @Put(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateEmployeeDto, @Request() req: any) {
    return this.service.update(id, dto, { name: req.user?.fullName ?? req.user?.name ?? 'System', role: req.user?.role ?? 'UNKNOWN' })
  }

  @Post(':id/offboarding')
  offboard(@Param('id', ParseIntPipe) id: number, @Body() dto: OffboardingDto, @Request() req: any) {
    return this.service.offboard(id, dto, { ...req.user, name: req.user?.fullName ?? req.user?.name ?? 'System', actorRole: req.user?.role ?? 'UNKNOWN' })
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    if (req.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Hanya ADMIN yang dapat menghapus data karyawan')
    }
    return this.service.remove(id, { name: req.user?.fullName ?? req.user?.name ?? 'System', role: req.user?.role ?? 'UNKNOWN' })
  }

  @Post(':id/photo')
  @UseInterceptors(FileInterceptor('photo', {
    storage: diskStorage({
      destination: join(process.cwd(), 'uploads', 'photos'),
      filename: (_req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1e9)
        cb(null, `photo-${unique}${extname(file.originalname)}`)
      },
    }),
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype.match(/\/(jpg|jpeg|png|webp)$/)) {
        return cb(new BadRequestException('Hanya file gambar (jpg, png, webp) yang diizinkan'), false)
      }
      cb(null, true)
    },
    limits: { fileSize: UPLOAD_LIMITS.PHOTO },
  }))
  async uploadPhoto(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('File tidak ditemukan')

    // diskStorage tidak isi file.buffer — baca dari disk untuk validasi magic bytes
    const { readFileSync, unlinkSync } = require('fs')
    const fileBuffer = readFileSync(file.path)
    try {
      await validateImageBuffer(fileBuffer)
    } catch (err) {
      // Hapus file yang tidak valid dari disk
      unlinkSync(file.path)
      throw err
    }

    const fotoKaryawan = `/uploads/photos/${file.filename}`
    return this.service.updatePhoto(id, fotoKaryawan)
  }
}
