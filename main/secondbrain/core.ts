// Point d'entrée unique vers le moteur Second Brain (packages/second-brain-core).
// Le reste de l'application importe depuis ce fichier, jamais directement depuis le paquet :
// si le moteur change de place ou de version, une seule ligne est à modifier.
export * from '../../../packages/second-brain-core/src/index.ts'
