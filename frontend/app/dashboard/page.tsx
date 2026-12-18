"use client"

import { useEffect, useState } from "react"
import { PageHeader } from "@/components/page-header"
import { KpiCards } from "@/components/dashboard/kpi-cards"
import { ImportFiles } from "@/components/dashboard/import-files"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  BreakdownBarChart,
  BreakdownPieChart,
  NoShowByClusterTrendChart,
  NoShowPerDayChart,
  RoutesPerDayChart,
  RouteDistributionChart,
  TopDriversChart,
} from "@/components/dashboard/dashboard-charts"
import {
  fetchDashboard,
  getApiErrorMessage,
  type DashboardPayload,
} from "@/lib/admin-api"
import { toast } from "sonner"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts"

export default function DashboardPage() {
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let active = true

    const loadDashboard = async () => {
      try {
        const data = await fetchDashboard()
        if (active) {
          setDashboard(data)
        }
      } catch (error) {
        toast.error(getApiErrorMessage(error, "Nao foi possivel carregar o dashboard"))
      } finally {
        if (active) {
          setIsLoading(false)
        }
      }
    }

    void loadDashboard()

    return () => {
      active = false
    }
  }, [])

  return (
    <div className="flex flex-col">
      <PageHeader title="Dashboard" />
      <div className="flex flex-col gap-6 p-6">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Dashboard Executivo</h2>
          <p className="text-sm text-muted-foreground">Visao geral operacional em tempo real</p>
        </div>

        <ImportFiles onImported={() => window.location.reload()} />

        {isLoading || !dashboard ? (
          <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
            Carregando indicadores do backend...
          </div>
        ) : (
          <>
            <KpiCards stats={dashboard.stats} />

            <div className="grid gap-4 grid-cols-1 lg:grid-cols-3">
              <RoutesPerDayChart data={dashboard.routesPerDay} />
              <RouteDistributionChart data={dashboard.routeDistribution} />
            </div>

            <div className="grid gap-4 grid-cols-1 lg:grid-cols-3">
              <TopDriversChart data={dashboard.topDrivers} />
              <RankingTable drivers={dashboard.topDrivers} />
            </div>

            <ReversionSection data={dashboard.reversion} />

            <NoShowAnalyticsSection data={dashboard.noShow} />
          </>
        )}
      </div>
    </div>
  )
}

function RankingTable({ drivers }: { drivers: DashboardPayload["topDrivers"] }) {
  const sorted = [...drivers].sort((a, b) => b.score - a.score)
  return (
    <div className="rounded-lg border bg-card">
      <div className="border-b p-4">
        <h3 className="text-base font-semibold text-card-foreground">Ranking por DS</h3>
        <p className="text-xs text-muted-foreground">Top motoristas ordenados por DS</p>
      </div>
      <div className="divide-y">
        {sorted.map((d, i) => (
          <div key={`${d.name}-${d.score}-${i}`} className="flex items-center gap-3 px-4 py-3">
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
              i < 3 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}>
              {i + 1}
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-card-foreground truncate">{d.name}</p>
              <p className="text-xs text-muted-foreground">{d.routes} rotas</p>
            </div>
            <span className="text-sm font-bold text-card-foreground">{d.score}%</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function ReversionSection({ data }: { data: DashboardPayload["reversion"] }) {
  const { today, byCluster, byDay } = data
  const top10Clusters = byCluster.slice(0, 10)
  const max = Math.max(...byCluster.map((c) => c.count), 1)

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-xl font-semibold text-foreground">Reversão de No-Show</h3>
        <p className="text-sm text-muted-foreground">Disponibilidade dos motoristas e aproveitamento do processo</p>
      </div>

      {/* KPIs do dia */}
      <div className="grid gap-4 grid-cols-2 md:grid-cols-5">
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Inscrições hoje</p>
            <p className="text-2xl font-bold">{today.inscricoes}</p>
            <p className="text-xs text-muted-foreground">Motoristas que marcaram disponibilidade</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Alocados</p>
            <p className="text-2xl font-bold text-emerald-600">{today.alocados}</p>
            <p className="text-xs text-muted-foreground">Receberam rota hoje</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Desperdiçados</p>
            <p className="text-2xl font-bold text-amber-600">{today.desperdicados}</p>
            <p className="text-xs text-muted-foreground">Marcaram mas não receberam rota</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Aproveitamento</p>
            <p className={`text-2xl font-bold ${today.utilizationRate >= 70 ? "text-emerald-600" : today.utilizationRate >= 40 ? "text-amber-600" : "text-red-600"}`}>
              {today.utilizationRate}%
            </p>
            <p className="text-xs text-muted-foreground">Inscritos que viraram rota</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Clusters s/ cobertura</p>
            <p className={`text-2xl font-bold ${today.zeroCoverageCount === 0 ? "text-emerald-600" : "text-red-600"}`}>
              {today.zeroCoverageCount}
            </p>
            <p className="text-xs text-muted-foreground">Regiões sem nenhum motorista</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 grid-cols-1 xl:grid-cols-2">
        {/* Histórico 7 dias */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Histórico — Últimos 7 dias</CardTitle>
            <CardDescription>Inscrições vs motoristas alocados por dia</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={byDay} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v) => v.slice(5)} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip
                  formatter={(value, name) => [value, name === "inscricoes" ? "Inscrições" : name === "alocados" ? "Alocados" : "Desperdiçados"]}
                  labelFormatter={(l) => `Data: ${l}`}
                />
                <Legend formatter={(v) => v === "inscricoes" ? "Inscrições" : v === "alocados" ? "Alocados" : "Desperdiçados"} />
                <Bar dataKey="inscricoes" fill="#6366f1" radius={[3,3,0,0]} />
                <Bar dataKey="alocados" fill="#10b981" radius={[3,3,0,0]} />
                <Bar dataKey="desperdicados" fill="#f59e0b" radius={[3,3,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Clusters com mais motoristas */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Clusters com mais motoristas hoje</CardTitle>
            <CardDescription>Regiões com maior cobertura de disponibilidade</CardDescription>
          </CardHeader>
          <CardContent>
            {byCluster.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Nenhuma disponibilidade registrada hoje.</p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {top10Clusters.map((item) => (
                  <div key={item.cluster} className="space-y-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="truncate text-card-foreground">{item.cluster}</span>
                      <Badge variant="outline">{item.count}</Badge>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted">
                      <div
                        className="h-1.5 rounded-full bg-violet-500 transition-all"
                        style={{ width: `${Math.round((item.count / max) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
                {byCluster.length > 10 && (
                  <p className="text-xs text-muted-foreground text-center pt-1">+{byCluster.length - 10} outros clusters</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function NoShowAnalyticsSection({ data }: { data: DashboardPayload["noShow"] }) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-xl font-semibold text-foreground">Analise de No-Show</h3>
        <p className="text-sm text-muted-foreground">Visao dedicada para recorrencia, concentracao e padroes operacionais</p>
      </div>

      <div className="grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="No-Show Total" value={String(data.summary.total)} hint="Historico consolidado" />
        <MetricCard label="Ultimos 30 Dias" value={String(data.summary.last30Days)} hint="Janela recente" />
        <MetricCard label="No-Show Hoje" value={String(data.summary.today)} hint="Referencia do dia atual" />
        <MetricCard label="Taxa de No-Show" value={`${data.summary.rate}%`} hint="Sobre o total de rotas registradas" />
      </div>

      <div className="grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Cidades Afetadas" value={String(data.summary.affectedCities)} hint={data.summary.topCity ? `Maior concentracao: ${data.summary.topCity}` : "Sem destaque"} />
        <MetricCard label="Clusters Afetados" value={String(data.summary.affectedClusters)} hint={data.summary.topCluster ? `Maior concentracao: ${data.summary.topCluster}` : "Sem destaque"} />
        <MetricCard label="Turno Mais Critico" value={data.summary.topShift || "-"} hint="Maior volume recente" />
        <MetricCard label="Cidade Mais Critica" value={data.summary.topCity || "-"} hint="Recorrencia mais alta" />
      </div>

      <div className="grid gap-4 grid-cols-1">
        <NoShowPerDayChart data={data.byDay} />
      </div>

      <div className="grid gap-4 grid-cols-1 xl:grid-cols-3">
        <BreakdownPieChart title="No-Show por Turno" description="Onde o problema concentra mais" data={data.byShift} />
        <BreakdownPieChart title="No-Show por Cidade" description="Top cidades com maior incidencia" data={data.byCity} />
        <BreakdownBarChart title="No-Show por Dia da Semana" description="Distribuicao semanal" data={data.byWeekday} />
      </div>

      <div className="grid gap-4 grid-cols-1">
        <NoShowByClusterTrendChart data={data.byClusterTrend} />
      </div>

      <div className="grid gap-4 grid-cols-1">
        <RecentNoShowCard rows={data.recentRoutes} />
      </div>
    </div>
  )
}

function MetricCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="text-2xl font-bold text-card-foreground">{value}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  )
}

function BreakdownCard({
  title,
  description,
  items,
}: {
  title: string
  description: string
  items: Array<{ label: string; count: number }>
}) {
  const max = Math.max(...items.map((item) => item.count), 1)

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length ? (
          <div className="flex flex-col gap-3">
            {items.map((item) => (
              <div key={`${title}-${item.label}`} className="space-y-1.5">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate text-card-foreground">{item.label}</span>
                  <Badge variant="outline">{item.count}</Badge>
                </div>
                <div className="h-2 rounded-full bg-muted">
                  <div
                    className="h-2 rounded-full bg-primary"
                    style={{ width: `${Math.max(6, (item.count / max) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Sem no-show suficiente para esta visao.</p>
        )}
      </CardContent>
    </Card>
  )
}

function RecentNoShowCard({ rows }: { rows: DashboardPayload["noShow"]["recentRoutes"] }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">No-Show Recentes</CardTitle>
        <CardDescription>Ultimas ocorrencias registradas</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <div className="flex flex-col gap-3">
            {rows.map((row) => (
              <div key={row.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{row.atId}</span>
                    <Badge variant="outline">{row.shift || "Sem turno"}</Badge>
                    <Badge variant="outline">{row.cluster || "Sem cluster"}</Badge>
                  </div>
                  <Badge variant="secondary">{row.assignmentSource}</Badge>
                </div>
                <p className="mt-2 text-sm font-medium text-card-foreground">
                  {row.cidade || "Sem cidade"}{row.bairro ? ` | ${row.bairro}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {row.driverName || "Sem motorista"}{row.driverId ? ` (${row.driverId})` : ""} {row.driverVehicleType ? `| ${row.driverVehicleType}` : ""}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {row.routeDate || row.updatedAt || row.createdAt || "-"}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum no-show recente encontrado.</p>
        )}
      </CardContent>
    </Card>
  )
}
