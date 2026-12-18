import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const AVAILABILITY_ENABLED_KEY = 'system:availability:enabled';

/**
 * Status inativo no cadastro do SPX: qualquer "Suspended" (Suspended, Suspended(KYC),
 * Pre-Suspended…) ou "Deactivated". Mesma regra do app desktop (isInactiveStatus).
 */
const isInactiveStatus = (status?: string | null) => /suspend|deactiv/i.test(status ?? '');

/**
 * Lista-mestre de BAIRRO PRINCIPAL + CIDADE para a enquete.
 * Bairro principal = bairro com mais pacotes na rota (1º da coluna "Bairro" da roteirização).
 * Mostramos cidade junto porque "Centro" se repete em várias cidades do interior.
 * Extraída da roteirização; refinar conforme a operação. A chave gravada é `${bairro}|${cidade}`.
 */
const BAIRROS: Array<{ bairro: string; cidade: string }> = [
  // Anápolis (urbano)
  { bairro: 'Centro', cidade: 'Anápolis' },
  { bairro: 'Jundiaí', cidade: 'Anápolis' },
  { bairro: 'JK Nova Capital', cidade: 'Anápolis' },
  { bairro: 'Eldorado', cidade: 'Anápolis' },
  { bairro: 'Vila Formosa', cidade: 'Anápolis' },
  { bairro: 'São João', cidade: 'Anápolis' },
  { bairro: 'Jardim Arco Verde', cidade: 'Anápolis' },
  { bairro: 'Santo André', cidade: 'Anápolis' },
  { bairro: 'Boa Vista', cidade: 'Anápolis' },
  { bairro: 'São Carlos', cidade: 'Anápolis' },
  { bairro: 'De Lourdes', cidade: 'Anápolis' },
  { bairro: 'Jardim Europa', cidade: 'Anápolis' },
  { bairro: 'Vila Santa Maria de Nazareth', cidade: 'Anápolis' },
  { bairro: 'Vila Santa Isabel', cidade: 'Anápolis' },
  { bairro: 'Maracanã', cidade: 'Anápolis' },
  { bairro: 'Cidade Jardim', cidade: 'Anápolis' },
  { bairro: 'Jardim Alexandrina', cidade: 'Anápolis' },
  { bairro: 'Vila Santa Terezinha', cidade: 'Anápolis' },
  { bairro: 'Setor Sul Jamil Miguel', cidade: 'Anápolis' },
  { bairro: 'Jardim Nações Unidas', cidade: 'Anápolis' },
  { bairro: 'Residencial Itatiaia', cidade: 'Anápolis' },
  { bairro: 'Parque das Primaveras', cidade: 'Anápolis' },
  { bairro: 'DAIA', cidade: 'Anápolis' },
  { bairro: 'Setor Industrial Munir Calixto', cidade: 'Anápolis' },
  { bairro: 'Jardim Esperança', cidade: 'Anápolis' },
  { bairro: 'Parque Calixtópolis', cidade: 'Anápolis' },
  { bairro: 'Víviam Parque', cidade: 'Anápolis' },
  { bairro: 'Jibran El Hadj', cidade: 'Anápolis' },
  { bairro: 'Residencial Copacabana', cidade: 'Anápolis' },
  { bairro: 'Jardim Suíço', cidade: 'Anápolis' },
  { bairro: 'Vila Fabril', cidade: 'Anápolis' },
  { bairro: 'Parque Brasília 2ª Etapa', cidade: 'Anápolis' },
  { bairro: 'Gran Ville', cidade: 'Anápolis' },
  { bairro: 'Jardim Primavera', cidade: 'Anápolis' },
  { bairro: 'Santo Antônio', cidade: 'Anápolis' },
  { bairro: 'Jardim Alvorada', cidade: 'Anápolis' },
  { bairro: 'Vila Jayara', cidade: 'Anápolis' },
  { bairro: 'Adriana Parque', cidade: 'Anápolis' },
  { bairro: 'Parque dos Pirineus', cidade: 'Anápolis' },
  { bairro: 'Jardim Progresso', cidade: 'Anápolis' },
  { bairro: 'Jardim das Américas', cidade: 'Anápolis' },
  { bairro: 'Parque Iracema', cidade: 'Anápolis' },
  { bairro: 'Parque Residencial das Flores', cidade: 'Anápolis' },
  { bairro: 'Santos Dumont', cidade: 'Anápolis' },
  { bairro: 'Recanto do Sol', cidade: 'Anápolis' },
  { bairro: 'Residencial Flor do Cerrado', cidade: 'Anápolis' },
  { bairro: 'Paraíso', cidade: 'Anápolis' },
  { bairro: 'Vila São Joaquim', cidade: 'Anápolis' },
  { bairro: 'Residencial Bela Vista', cidade: 'Anápolis' },
  { bairro: 'Residencial Aldeia dos Sonhos', cidade: 'Anápolis (Sousânia)' },
  // Interior / outras cidades (marcar pela cidade — "Centro" se repete)
  { bairro: 'Centro', cidade: 'Ouro Verde de Goiás' },
  { bairro: 'Centro', cidade: 'Campo Limpo de Goiás' },
  { bairro: 'Centro', cidade: 'Leopoldo de Bulhões' },
  { bairro: 'Planalmira', cidade: 'Abadiânia' },
  { bairro: 'Centro', cidade: 'Abadiânia' },
  { bairro: 'Centro', cidade: 'Gameleira de Goiás' },
  { bairro: 'Centro', cidade: 'Silvânia' },
  { bairro: 'Park Anchieta', cidade: 'Silvânia' },
  { bairro: 'Centro', cidade: 'Vianópolis' },
];

@Controller('api/public')
export class PublicController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get('driver/:id')
  async getDriver(@Param('id') id: string) {
    const enabled = await this.redis.get<boolean>(AVAILABILITY_ENABLED_KEY);
    if (!enabled) return { ok: false, message: 'O sistema de disponibilidade está fechado no momento.' };

    const driverId = id.trim();
    const driver = await this.prisma.driver.findUnique({
      where: { id: driverId },
      select: {
        id: true,
        name: true,
        vehicleType: true,
        priorityScore: true,
        ds: true,
        noShowCount: true,
        declineRate: true,
        status: true,
        suspensionReason: true,
        spxBlocklisted: true,
      },
    });
    if (!driver) return { ok: false, message: 'Motorista não encontrado.' };

    // Status do cadastro (igual ao app): Suspended/Deactivated ou blocklist do SPX não pode se disponibilizar.
    if (isInactiveStatus(driver.status) || driver.spxBlocklisted) {
      const motivo = driver.suspensionReason ? ` (${driver.suspensionReason})` : '';
      const rotulo = driver.spxBlocklisted ? 'bloqueado no SPX' : `com status "${driver.status}"`;
      return {
        ok: false,
        blocked: true,
        status: driver.status,
        message: `Seu cadastro está ${rotulo}${motivo}. Procure o analista — não é possível se disponibilizar.`,
      };
    }

    const routesDone = await (this.prisma as any).route.count({
      where: { driverId, status: { in: ['APROVADA', 'EXPORTADA'] } },
    });

    // Verifica rota já atribuída
    const activeRoute = await (this.prisma as any).route.findFirst({
      where: { driverId, status: { in: ['ATRIBUIDA', 'APROVADA'] } },
      select: { atId: true },
    });
    if (activeRoute) {
      return { ok: false, message: `Você já possui a rota ${activeRoute.atId} atribuída.` };
    }

    // Disponibilidade já registrada hoje (para editar)
    const today = new Date().toISOString().slice(0, 10);
    const existing = await (this.prisma as any).driverQueueAvailability.findUnique({
      where: { driverId_date: { driverId, date: today } },
      select: { bairros: true, dobras: true, clusters: true },
    });

    return {
      ok: true,
      driver: { ...driver, routesDone },
      existingBairros: existing?.bairros ? existing.bairros.map((b: string) => b.normalize('NFC')) : null,
      existingDobras: existing?.dobras ? existing.dobras.map((d: string) => d.normalize('NFC')) : null,
    };
  }

  /**
   * Lista de bairro principal + cidade para a enquete.
   * Fonte: a roteirização IMPORTADA na tela (Route). Enquanto não houver import,
   * cai para a lista-mestre fixa (BAIRROS) para a enquete não ficar vazia.
   */
  @Get('bairros')
  async getBairros() {
    const routes = await (this.prisma as any).route.findMany({
      where: { bairro: { not: null } },
      select: { bairro: true, cidade: true },
    });
    const seen = new Set<string>();
    const bairros: Array<{ bairro: string; cidade: string }> = [];
    for (const r of routes) {
      const bairro = String(r.bairro || '').trim().normalize('NFC');
      if (!bairro) continue;
      const cidade = (String(r.cidade || '').trim() || 'Anápolis').normalize('NFC');
      const key = `${bairro}|${cidade}`;
      if (seen.has(key)) continue;
      seen.add(key);
      bairros.push({ bairro, cidade });
    }
    // Ordena por cidade e depois bairro para a UI agrupar bonito.
    bairros.sort((a, b) => a.cidade.localeCompare(b.cidade) || a.bairro.localeCompare(b.bairro));
    if (!bairros.length) {
      return { ok: true, bairros: BAIRROS, source: 'fallback' };
    }
    return { ok: true, bairros, source: 'import' };
  }

  /** Mantido por compatibilidade com versões antigas da página (não usar). */
  @Get('clusters')
  async getClusters() {
    return { ok: true, clusters: BAIRROS.map((b) => ({ cluster: `${b.bairro} — ${b.cidade}`, vehicleType: null })) };
  }

  @Post('availability')
  async markAvailability(
    @Body() body: { driverId: string; bairros?: string[]; dobras?: string[]; clusters?: string[] },
  ) {
    const driverId = body.driverId?.trim();
    // Normaliza acentos para NFC: as chaves "Bairro|Cidade" têm que casar com as de getBairros,
    // independentemente de a origem do acento ter vindo em NFC ou NFD.
    const nfc = (s: string) => String(s || '').normalize('NFC');
    // Aceita `bairros` (novo) ou `clusters` (página antiga em cache) como a seleção principal.
    const bairros = (body.bairros ?? body.clusters ?? []).filter(Boolean).map(nfc);
    // Dobra só vale para bairro que o motorista marcou que faz.
    const dobras = (body.dobras ?? []).map(nfc).filter((d) => bairros.includes(d));

    if (!driverId || !bairros.length) {
      return { ok: false, message: 'Selecione pelo menos um bairro.' };
    }

    const driver = await this.prisma.driver.findUnique({
      where: { id: driverId },
      select: { id: true, vehicleType: true, status: true, spxBlocklisted: true },
    });
    if (!driver) return { ok: false, message: 'Motorista não encontrado.' };
    if (isInactiveStatus(driver.status) || driver.spxBlocklisted) {
      return { ok: false, message: 'Seu cadastro está suspenso/bloqueado. Procure o analista.' };
    }

    const today = new Date().toISOString().slice(0, 10);

    await (this.prisma as any).driverQueueAvailability.upsert({
      where: { driverId_date: { driverId: driver.id, date: today } },
      create: { driverId: driver.id, bairros, dobras, clusters: [], vehicleType: driver.vehicleType, date: today },
      update: { bairros, dobras, vehicleType: driver.vehicleType },
    });

    return { ok: true, message: 'Disponibilidade registrada com sucesso!' };
  }
}
