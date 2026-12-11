const long = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const short = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

export const formatDateTime = (iso: string): string => long.format(new Date(iso))
export const formatDate = (iso: string): string => short.format(new Date(iso))
