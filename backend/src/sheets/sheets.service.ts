import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * ATENÇÃO: o Google Sheets foi REMOVIDO do backend. Os dados (rotas e motoristas)
 * agora entram por IMPORTAÇÃO DE ARQUIVO na tela (ver ImportModule / ImportController),
 * e a fonte da verdade é o Postgres (tabelas Route e Driver).
 *
 * Esta classe continua existindo apenas como um shim de compatibilidade DB-only:
 * mantém as assinaturas que os chamadores legados usam (app.service, route.service,
 * telegram.controller, sync.service) sem nenhuma chamada ao Google. Os métodos que
 * liam de planilha retornam vazio; os que escreviam na planilha agora gravam só no banco.
 * Renomear a classe/módulo é um follow-up barato — mantido o nome para não espalhar o diff.
 */

export interface ReatribuicaoRoute {
  rowIndex: number;
  atId: string;
  gaiola?: string;
  cluster?: string;
  cidade?: string;
  requiredVehicleType?: string;
  routeDate?: string;
  km?: string;
  spr?: string;
  paradas?: string;
  requestedDriverId?: string;
}

export interface RotaDisponivel {
  rowIndex: number;
  atId: string;
  gaiola?: string;
  cluster?: string;
  cidade?: string;
  vehicleType?: string;
  driverId?: string;
}

@Injectable()
export class SheetsService {
  constructor(private readonly prisma: PrismaService) {}

  // ----- Leituras de planilha: descontinuadas (Google removido) -----
  // Retornam vazio para que os callsites defensivos (try/catch → Map/array vazio) sigam
  // funcionando sem a planilha. Os dados reais entram pela importação de arquivo.

  async getRows(_range: string): Promise<string[][]> {
    return [];
  }

  async getReatribuicaoRoutes(): Promise<ReatribuicaoRoute[]> {
    return [];
  }

  async getAssignmentOverviewRows(): Promise<string[][]> {
    return [];
  }

  /**
   * IDs de motoristas que já têm rota — agora derivado do banco:
   * qualquer Route com requestedDriverId preenchido ou status atribuído/aprovado.
   */
  async getActiveDriverIdsFromAssignmentOverview(): Promise<string[]> {
    const rows = await this.prisma.route.findMany({
      where: {
        OR: [
          { requestedDriverId: { not: null } },
          { status: { in: ['ATRIBUIDA', 'APROVADA'] as any } },
        ],
      },
      select: { requestedDriverId: true, driverId: true },
    });
    const ids = new Set<string>();
    for (const r of rows) {
      const id = (r.requestedDriverId || r.driverId || '').trim();
      if (id) ids.add(id);
    }
    return Array.from(ids);
  }

  // ----- Escritas de planilha: descontinuadas (viram no-op ou gravam só no banco) -----

  async batchUpdateValues(_updates: { range: string; values: string[][] }[]) {
    return;
  }

  async clearValues(_range: string) {
    return;
  }

  async ensureSheetExists(_sheetName: string) {
    return;
  }

  /** Compat: sem cache Redis, no-op. */
  async clearDriverRouteCache(_driverId: string) {
    return;
  }

  /**
   * Compat: a noção de "janela de cálculo" (shift atual) foi descontinuada.
   * Retorna null para callsites legados — eles aplicam fallback próprio.
   */
  async getCurrentCalculationWindow(): Promise<{ date: string; shift: 'AM' | 'PM' | 'PM2' } | null> {
    return null;
  }

  /**
   * Registra a intenção de atribuição — agora SÓ no Postgres (Route.requestedDriverId).
   * Antes espelhava na coluna "ID Sugerido" da planilha Reatribuição.
   */
  async updateAssignmentRequest(routeId: string, driverId: string) {
    const route = await this.prisma.route.findUnique({
      where: { id: routeId },
      select: { id: true },
    });
    if (!route) return false;
    await this.prisma.route.update({
      where: { id: route.id },
      data: { requestedDriverId: String(driverId) },
    });
    return true;
  }

  async clearAssignmentRequest(routeId: string) {
    const route = await this.prisma.route.findUnique({
      where: { id: routeId },
      select: { id: true },
    });
    if (!route) return false;
    await this.prisma.route.update({
      where: { id: route.id },
      data: { requestedDriverId: null },
    });
    return true;
  }

  /**
   * Verifica se um motorista já tem rota — consulta Driver.hasActiveRoute no DB.
   */
  async driverAlreadyHasRoute(driverId: string): Promise<boolean> {
    const driver = await this.prisma.driver.findUnique({
      where: { id: String(driverId) },
      select: { hasActiveRoute: true },
    });
    return !!driver?.hasActiveRoute;
  }

  /** Dados do motorista — do banco (antes lia da planilha Perfil de Motorista). */
  async getDriverVehicle(driverId: number | string): Promise<{
    id: string;
    name: string;
    vehicleType: string;
  } | null> {
    const driver = await this.prisma.driver.findUnique({
      where: { id: String(driverId) },
      select: { id: true, name: true, vehicleType: true },
    });
    if (!driver) return null;
    return {
      id: driver.id,
      name: driver.name || '',
      vehicleType: driver.vehicleType || '',
    };
  }

  /**
   * Rotas disponíveis para o bot — direto do banco (Route).
   * O Route é alimentado pela importação de arquivo (roteirização).
   */
  async getAvailableRoutes(vehicleType: string): Promise<RotaDisponivel[]> {
    const routes = await this.prisma.route.findMany({
      where: {
        status: 'DISPONIVEL',
        requiredVehicleType: { equals: vehicleType, mode: 'insensitive' },
      },
      select: {
        sheetRowNumber: true,
        atId: true,
        gaiola: true,
        cluster: true,
        cidade: true,
        requiredVehicleType: true,
        requestedDriverId: true,
      },
    });
    return routes.map((r) => ({
      rowIndex: r.sheetRowNumber || 0,
      atId: r.atId,
      gaiola: r.gaiola || '',
      cluster: r.cluster || '',
      cidade: r.cidade || '',
      vehicleType: r.requiredVehicleType || '',
      driverId: r.requestedDriverId || '',
    }));
  }

  async getAllAvailableRoutes(): Promise<RotaDisponivel[]> {
    const routes = await this.prisma.route.findMany({
      where: { status: 'DISPONIVEL' },
      select: {
        sheetRowNumber: true,
        atId: true,
        gaiola: true,
        cluster: true,
        cidade: true,
        requiredVehicleType: true,
        requestedDriverId: true,
      },
    });
    return routes.map((r) => ({
      rowIndex: r.sheetRowNumber || 0,
      atId: r.atId,
      gaiola: r.gaiola || '',
      cluster: r.cluster || '',
      cidade: r.cidade || '',
      vehicleType: r.requiredVehicleType || '',
      driverId: r.requestedDriverId || '',
    }));
  }

  /**
   * Marca uma rota como atribuída a um motorista — SÓ no banco (Route.requestedDriverId).
   */
  async assignRoute(atId: string, driverId: number | string): Promise<boolean> {
    const route = await this.prisma.route.findUnique({
      where: { atId: String(atId) },
      select: { id: true, requestedDriverId: true, status: true },
    });
    if (!route) return false;
    if (route.requestedDriverId) return false;
    if (route.status !== 'DISPONIVEL') return false;

    await this.prisma.route.update({
      where: { id: route.id },
      data: { requestedDriverId: String(driverId) },
    });
    return true;
  }
}
