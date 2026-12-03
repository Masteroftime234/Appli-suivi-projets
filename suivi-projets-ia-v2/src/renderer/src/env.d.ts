import type { Api } from '../../shared/ipc'

export {}
declare global {
  interface Window {
    api?: Api
  }
}
