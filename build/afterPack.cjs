// Après l'empaquetage : on « grille » des fusibles Electron dans l'exécutable pour fermer des portes d'entrée inutiles.
// • ELECTRON_RUN_AS_NODE, NODE_OPTIONS et --inspect sont ignorés : impossible de lancer l'application comme un simple Node.js.
// • Les cookies (sessions Claude/ChatGPT) sont chiffrés sur le disque par le système.
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses')
const path = require('path')

exports.default = async function afterPack(context) {
  const { electronPlatformName, appOutDir, packager } = context
  const name = packager.appInfo.productFilename
  const exe =
    electronPlatformName === 'darwin' ? path.join(appOutDir, `${name}.app`)
      : electronPlatformName === 'win32' ? path.join(appOutDir, `${name}.exe`)
        : path.join(appOutDir, packager.executableName)
  await flipFuses(exe, {
    version: FuseVersion.V1,
    // macOS sans certificat : la signature « ad hoc » est refaite après la modification.
    resetAdHocDarwinSignature: electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true
  })
}
