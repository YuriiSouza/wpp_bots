// No celular, src/lib/storage.ts instala um shim em globalThis.window / globalThis.electron
// para que as libs compartilhadas com o app do PC (que chamam window.electron.ipcRenderer)
// rodem sem alteração.
interface Window {
  electron: {
    ipcRenderer: {
      invoke: (channel: string, ...args: unknown[]) => Promise<any>
    }
  }
}
