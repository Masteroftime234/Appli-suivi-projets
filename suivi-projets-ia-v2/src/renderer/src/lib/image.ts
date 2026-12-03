// Recadre l'image en carré, la réduit à 256 px et la renvoie en data URL : tout reste dans la base locale.
export async function fileToAvatar(file: File, size = 256): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Format non pris en charge (PNG, JPEG ou WebP).')
  if (file.size > 10 * 1024 * 1024) throw new Error('Image trop lourde (10 Mo maximum).')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Image illisible.'))
      el.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Traitement d’image indisponible.')
    const side = Math.min(img.width, img.height)
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size)
    return canvas.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85)
  } finally {
    URL.revokeObjectURL(url)
  }
}
