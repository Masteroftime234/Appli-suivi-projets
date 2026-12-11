import type { Api } from '../../shared/ipc'

export {}
declare global {
  /** Version de l'application (package.json), injectée à la compilation. */
  const __APP_VERSION__: string
  interface Window {
    api?: Api
  }
}
