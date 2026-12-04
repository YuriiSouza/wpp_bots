import { useEffect, useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { completeSignInFromRedirect } from '@/lib/googleAuth'

// Retorno do login Google (com.googleusercontent.apps…:/oauthredirect?code=…).
// Conclui o login aqui mesmo (troca o código pelo token) e volta para Configurações.
WebBrowser.maybeCompleteAuthSession()

export default function OAuthRedirect() {
  const params = useLocalSearchParams<{ code?: string; error?: string }>()
  const [msg, setMsg] = useState('Concluindo login…')

  useEffect(() => {
    let alive = true
    const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/config') }
    void (async () => {
      if (params.error) { setMsg(`Login falhou: ${params.error}`); setTimeout(leave, 2500); return }
      const r = await completeSignInFromRedirect(String(params.code ?? ''))
      if (!alive) return
      if (r.error) { setMsg(`Login falhou: ${r.error}`); setTimeout(leave, 3000); return }
      leave()
    })()
    return () => { alive = false }
  }, [params.code, params.error])

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#0f1117', padding: 24 }}>
      <ActivityIndicator color="#8b5cf6" />
      <Text style={{ color: '#e2e8f0', textAlign: 'center' }}>{msg}</Text>
    </View>
  )
}
