"use client"

import { useRef, useState, type ChangeEvent } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import { Upload, Loader2, FileUp } from "lucide-react"

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001"

type Kind = "routes" | "drivers"

/**
 * Importação de arquivos na tela (substitui o Google Sheets).
 * Sobe a roteirização do dia (gera as rotas + a lista de bairros da enquete) e o
 * perfil de motoristas (status/DS/veículo). Formato esperado: TSV copiado da planilha.
 */
export function ImportFiles({ onImported }: { onImported?: () => void }) {
  const [busy, setBusy] = useState<Kind | null>(null)
  const routesRef = useRef<HTMLInputElement>(null)
  const driversRef = useRef<HTMLInputElement>(null)

  const upload = async (kind: Kind, file: File) => {
    setBusy(kind)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const token = typeof window !== "undefined" ? localStorage.getItem("auth_token") : null
      const res = await fetch(`${API_URL}/api/admin/import/${kind}`, {
        method: "POST",
        body: fd,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })
      const data = await res.json()
      if (!data.ok) {
        toast.error(data.message || "Falha na importação.")
        return
      }
      if (kind === "routes") {
        toast.success(`Roteirização importada: ${data.imported} rotas, ${data.bairros} bairros.`)
      } else {
        toast.success(`Motoristas importados: ${data.upserted}.`)
      }
      onImported?.()
    } catch {
      toast.error("Erro ao enviar o arquivo.")
    } finally {
      setBusy(null)
    }
  }

  const onPick = (kind: Kind) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) void upload(kind, file)
    e.target.value = ""
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileUp className="h-5 w-5" /> Importar arquivos
        </CardTitle>
        <CardDescription>
          Suba a roteirização do dia e o perfil de motoristas (TSV, copiado da planilha). Substitui o
          Google Sheets. A roteirização também define os bairros da enquete.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row">
        <input
          ref={routesRef}
          type="file"
          accept=".tsv,.csv,.txt,text/plain,text/tab-separated-values"
          className="hidden"
          onChange={onPick("routes")}
        />
        <input
          ref={driversRef}
          type="file"
          accept=".tsv,.csv,.txt,text/plain,text/tab-separated-values"
          className="hidden"
          onChange={onPick("drivers")}
        />
        <Button
          variant="outline"
          className="h-11 flex-1"
          onClick={() => routesRef.current?.click()}
          disabled={busy !== null}
        >
          {busy === "routes" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Upload className="mr-2 h-4 w-4" />
          )}
          Roteirização do dia
        </Button>
        <Button
          variant="outline"
          className="h-11 flex-1"
          onClick={() => driversRef.current?.click()}
          disabled={busy !== null}
        >
          {busy === "drivers" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Upload className="mr-2 h-4 w-4" />
          )}
          Perfil de motoristas
        </Button>
      </CardContent>
    </Card>
  )
}
