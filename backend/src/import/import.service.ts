import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RouteStatus } from '@prisma/client';

export interface RouteImportSummary {
  parsed: number;
  imported: number;
  assigned: number;
  bairros: number;
}

export interface DriverImportSummary {
  parsed: number;
  upserted: number;
}

/**
 * Importação de arquivos na tela (substitui o Google Sheets).
 * O analista cola/sobe o export da roteirização (TSV, igual ao app) e o perfil de
 * motoristas; o parser aqui espelha o `noshowRouteParser` do desktop-app, com o
 * acréscimo da coluna "Bairro" (que o app não usa) para a enquete de disponibilidade.
 */
@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Quebra o texto em linhas/colunas. Esperado TSV (copiado da planilha do SPX);
   * se não houver TAB no cabeçalho, cai para vírgula. Nunca usamos ";" como separador
   * porque a célula de Bairro usa ";" internamente ("De Lourdes: 32; Setor: 13").
   */
  private splitRows(text: string): string[][] {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+$/, ''))
      .filter((l) => l.length > 0);
    if (!lines.length) return [];
    const delimiter = lines[0].includes('\t') ? '\t' : ',';
    return lines.map((l) => l.split(delimiter));
  }

  private headerIndex(header: string[], candidates: string[]): number {
    for (const c of candidates) {
      const i = header.indexOf(c);
      if (i >= 0) return i;
    }
    return -1;
  }

  private cell(cols: string[], idx: number): string {
    if (idx < 0) return '';
    return (cols[idx] ?? '').trim();
  }

  /** Normaliza o tipo de veículo para o domínio (MOTO | PASSEIO | FIORINO | VAN). */
  private normalizeVehicle(raw?: string | null): string | null {
    const s = String(raw || '').trim().toUpperCase();
    if (!s) return null;
    if (s.includes('MOTO')) return 'MOTO';
    if (s.includes('FIORINO')) return 'FIORINO';
    if (s.includes('VAN')) return 'VAN';
    if (s.includes('PASSEIO') || s.includes('CARRO') || s.includes('HATCH') || s.includes('SEDAN'))
      return 'PASSEIO';
    return s;
  }

  /**
   * Bairro principal = o bairro com mais pacotes, que no export é o PRIMEIRO da célula
   * "De Lourdes: 32; Setor Summerville: 13; ...". Pegamos o texto antes do primeiro ":".
   */
  private mainBairro(raw?: string | null): string | null {
    const s = String(raw || '').trim();
    if (!s) return null;
    const firstSegment = (s.split(';')[0] ?? '').trim();
    const name = (firstSegment.split(':')[0] ?? '').trim();
    return name || null;
  }

  /**
   * Importa a roteirização do dia (TSV). Substitui TODAS as rotas (fonte única do dia).
   * Só apaga/recarrega se o arquivo trouxe pelo menos 1 rota válida (não zera à toa).
   */
  async importRoutes(text: string): Promise<RouteImportSummary> {
    const rows = this.splitRows(text);
    if (rows.length < 2) {
      return { parsed: 0, imported: 0, assigned: 0, bairros: 0 };
    }

    const header = rows[0].map((h) => h.trim().toLowerCase());
    const I = {
      atId: this.headerIndex(header, ['at / to', 'at/to', 'at', 'ats']),
      gaiola: this.headerIndex(header, ['gaiola']),
      paradas: this.headerIndex(header, ['parada', 'paradas']),
      spr: this.headerIndex(header, ['spr']),
      cidade: this.headerIndex(header, ['cidade']),
      km: this.headerIndex(header, ['km']),
      vehicle: this.headerIndex(header, ['tipo de veículo', 'tipo de veiculo', 'veículo', 'veiculo']),
      clusters: this.headerIndex(header, ['clusters', 'cluster']),
      bairro: this.headerIndex(header, ['bairro', 'bairros']),
      driverLoad: this.headerIndex(header, ['driver carregado', 'driver load']),
    };

    const data: Array<Record<string, unknown>> = [];
    const bairrosSet = new Set<string>();
    let assigned = 0;
    const seen = new Set<string>();

    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i];
      const atId = this.cell(cols, I.atId);
      if (!atId || !atId.toUpperCase().startsWith('AT')) continue;
      if (seen.has(atId)) continue; // evita duplicado (chave única)
      seen.add(atId);

      const driverLoad = this.cell(cols, I.driverLoad) || null;
      const bairro = this.mainBairro(this.cell(cols, I.bairro));
      const cidade = this.cell(cols, I.cidade) || null;
      if (bairro) bairrosSet.add(`${bairro}|${cidade ?? ''}`);
      if (driverLoad) assigned += 1;

      data.push({
        id: atId,
        atId,
        gaiola: this.cell(cols, I.gaiola) || null,
        cluster: this.cell(cols, I.clusters) || null,
        cidade,
        bairro,
        requiredVehicleType: this.normalizeVehicle(this.cell(cols, I.vehicle)),
        km: this.cell(cols, I.km) || null,
        spr: this.cell(cols, I.spr) || null,
        paradas: this.cell(cols, I.paradas) || null,
        requestedDriverId: null,
        status: (driverLoad ? 'ATRIBUIDA' : 'DISPONIVEL') as RouteStatus,
      });
    }

    if (data.length) {
      await this.prisma.route.deleteMany({});
      await this.prisma.route.createMany({ data: data as any, skipDuplicates: true });
    }

    this.logger.log(
      `Import rotas: ${data.length} rotas (${assigned} já carregadas), ${bairrosSet.size} bairros.`,
    );
    return { parsed: data.length, imported: data.length, assigned, bairros: bairrosSet.size };
  }

  /**
   * Importa o perfil de motoristas (TSV). Faz upsert por Driver ID — NÃO apaga motoristas,
   * pois score/no-show/recusa/blocklist são geridos pelo próprio sistema, não pelo arquivo.
   */
  async importDrivers(text: string): Promise<DriverImportSummary> {
    const rows = this.splitRows(text);
    if (rows.length < 2) return { parsed: 0, upserted: 0 };

    const header = rows[0].map((h) => h.trim().toLowerCase());
    const I = {
      id: this.headerIndex(header, ['driver id', 'driverid', 'id']),
      name: this.headerIndex(header, ['driver name', 'nome', 'name']),
      vehicle: this.headerIndex(header, ['vehicle type', 'tipo de veículo', 'tipo de veiculo', 'veículo', 'veiculo']),
      status: this.headerIndex(header, ['status', 'driver status']),
      ds: this.headerIndex(header, ['ds', 'ds %', 'ds%', 'ds médio', 'ds medio', 'ds atual', 'ds final']),
    };

    let upserted = 0;
    let parsed = 0;
    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i];
      const id = this.cell(cols, I.id);
      if (!id) continue;
      parsed += 1;
      const name = this.cell(cols, I.name) || null;
      const vehicleType = this.normalizeVehicle(this.cell(cols, I.vehicle));
      const status = this.cell(cols, I.status) || null;
      const ds = this.cell(cols, I.ds) || null;

      await this.prisma.driver.upsert({
        where: { id },
        update: { name, vehicleType, status, ds },
        create: { id, name, vehicleType, status, ds },
      });
      upserted += 1;
    }

    this.logger.log(`Import motoristas: ${upserted}/${parsed} upserts.`);
    return { parsed, upserted };
  }
}
