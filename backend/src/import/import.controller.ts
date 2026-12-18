import { Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ImportService } from './import.service';

/**
 * Endpoints de importação de arquivo (substituem a sincronização com o Google Sheets).
 * O frontend admin sobe: a roteirização do dia (/routes) e o perfil de motoristas (/drivers).
 */
@Controller('api/admin/import')
export class ImportController {
  constructor(private readonly importService: ImportService) {}

  @Post('routes')
  @UseInterceptors(FileInterceptor('file'))
  async importRoutes(@UploadedFile() file: any) {
    if (!file?.buffer) return { ok: false, message: 'Nenhum arquivo enviado.' };
    const text = file.buffer.toString('utf8');
    const summary = await this.importService.importRoutes(text);
    if (!summary.parsed) {
      return { ok: false, message: 'Nenhuma rota válida encontrada no arquivo (confira o cabeçalho/colunas).' };
    }
    return { ok: true, ...summary };
  }

  @Post('drivers')
  @UseInterceptors(FileInterceptor('file'))
  async importDrivers(@UploadedFile() file: any) {
    if (!file?.buffer) return { ok: false, message: 'Nenhum arquivo enviado.' };
    const text = file.buffer.toString('utf8');
    const summary = await this.importService.importDrivers(text);
    if (!summary.parsed) {
      return { ok: false, message: 'Nenhum motorista encontrado no arquivo (confira o cabeçalho/colunas).' };
    }
    return { ok: true, ...summary };
  }
}
