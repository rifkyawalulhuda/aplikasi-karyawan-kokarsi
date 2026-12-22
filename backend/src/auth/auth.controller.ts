import { Controller, Post, Body, UseGuards, Request, Put, Delete, UseInterceptors, UploadedFile, BadRequestException } from '@nestjs/common'
import { AuthService } from './auth.service'
import { AuthGuard } from '@nestjs/passport'
import { Throttle } from '@nestjs/throttler'
import { FileInterceptor } from '@nestjs/platform-express'
import { diskStorage } from 'multer'
import { extname, join } from 'path'
import { existsSync, unlinkSync } from 'fs'
import { IsString, MinLength } from 'class-validator'
import { validateImageBuffer } from '../shared/file-validation.util'
import { UPLOAD_LIMITS } from '../shared/upload-policy'
import { ActivityLogService } from '../activity-log/activity-log.service'

class LoginDto {
  @IsString() @MinLength(1) employeeNo: string
  @IsString() @MinLength(1) password: string
}

class ChangePasswordDto {
  @IsString() oldPassword: string
  @IsString() @MinLength(6) newPassword: string
}

class RefreshTokenDto {
  @IsString() @MinLength(10) refreshToken: string
}

function profilePhotoDir() {
  const dir = join(process.cwd(), 'uploads', 'profile-photos')
  if (!existsSync(dir)) {
    const { mkdirSync } = require('fs')
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    private activityLog: ActivityLogService,
  ) {}

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('login')
  async login(@Body() dto: LoginDto) {
    const admin = await this.auth.validateAdmin(dto.employeeNo, dto.password)
    return this.auth.login(admin)
  }

  /** Sliding session: tukar refresh token valid dengan pasangan token baru. */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('refresh')
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.auth.refreshSession(dto.refreshToken)
  }

  /** Cabut seluruh sesi akun pemilik refresh token (dipakai saat logout). */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('revoke')
  async revoke(@Body() dto: RefreshTokenDto) {
    await this.auth.revokeByRefreshToken(dto.refreshToken)
    return { success: true }
  }

  @UseGuards(AuthGuard('jwt'))
  @Put('change-password')
  async changePassword(@Request() req: any, @Body() dto: ChangePasswordDto) {
    const name = req.user?.fullName ?? req.user?.name ?? req.user?.employeeNo ?? 'User'
    const role = req.user?.role ?? 'UNKNOWN'

    let result: any
    if (req.user.kind === 'user_account') {
      result = await this.auth.changeUserPassword(req.user.sub, dto.oldPassword, dto.newPassword)
    } else {
      result = await this.auth.changePassword(req.user.sub, dto.oldPassword, dto.newPassword)
    }

    void this.activityLog.log({
      action: 'UPDATE',
      module: 'Keamanan',
      targetLabel: `Ubah Password — ${name}`,
      performedBy: name,
      performedByRole: role,
      detail: 'Password akun berhasil diubah',
    })

    return result
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('logout')
  async logout(@Request() req: any) {
    await this.auth.revokeSession(req.user.sub, req.user.kind)
    return { success: true }
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('profile/photo')
  @UseInterceptors(FileInterceptor('photo', {
    storage: diskStorage({
      destination: (_req, _file, cb) => cb(null, profilePhotoDir()),
      filename: (_req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1e9)
        cb(null, `profile-${unique}${extname(file.originalname)}`)
      },
    }),
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype.match(/\/(jpg|jpeg|png|webp)$/)) {
        return cb(new BadRequestException('Hanya file gambar JPG, PNG, atau WEBP yang diizinkan'), false)
      }
      cb(null, true)
    },
    limits: { fileSize: UPLOAD_LIMITS.PHOTO },
  }))
  async uploadProfilePhoto(@Request() req: any, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('File foto tidak ditemukan')

    const { readFileSync } = require('fs')
    const fileBuffer = readFileSync(file.path)
    try {
      await validateImageBuffer(fileBuffer)
    } catch (err: any) {
      unlinkSync(file.path)
      throw new BadRequestException(err?.message ?? 'File gambar tidak valid')
    }

    const photoUrl = `/uploads/profile-photos/${file.filename}`
    await this.auth.updateProfilePhoto(req.user.sub, req.user.kind, photoUrl)
    return { photoUrl }
  }

  @UseGuards(AuthGuard('jwt'))
  @Delete('profile/photo')
  async deleteProfilePhoto(@Request() req: any) {
    const previousUrl = await this.auth.getProfilePhoto(req.user.sub, req.user.kind)
    if (previousUrl) {
      const filePath = join(process.cwd(), previousUrl.replace(/^\//, ''))
      if (existsSync(filePath)) {
        try { unlinkSync(filePath) } catch { /* non-fatal */ }
      }
    }
    await this.auth.clearProfilePhoto(req.user.sub, req.user.kind)
    return { deleted: true }
  }
}
