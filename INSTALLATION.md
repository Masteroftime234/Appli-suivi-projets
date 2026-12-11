# Installer Suivi Projets IA

## Fabriquer l'installateur (une seule fois, sur l'ordinateur concerné)
L'installateur Windows se fabrique sur Windows, le .dmg sur un Mac.
1. Installer **Node.js 20 ou plus récent** depuis https://nodejs.org (version « LTS »).
2. Copier le dossier du projet sur l'ordinateur, puis ouvrir un terminal dans ce dossier
   (Windows : clic droit dans le dossier → « Ouvrir dans le terminal » ; Mac : application Terminal, puis `cd` vers le dossier).
3. Taper `npm install` puis attendre la fin (quelques minutes la première fois).
4. Taper :
   - Windows : `npm run dist:win` → l'installateur est dans `dist\Suivi-Projets-IA-Setup-3.0.0.exe`
   - macOS : `npm run dist:mac` → le fichier est dans `dist/Suivi-Projets-IA-3.0.0-arm64.dmg` (Mac Apple Silicon) ou `-x64.dmg` (Mac Intel)

## Windows
1. Double-cliquer sur `Suivi-Projets-IA-Setup-3.0.0.exe`.
2. L'application n'est pas signée : si Windows affiche « Windows a protégé votre ordinateur », cliquer sur **Informations complémentaires** puis **Exécuter quand même**.
3. Choisir le dossier d'installation, puis Terminer. Un raccourci est créé sur le Bureau et dans le menu Démarrer.

## macOS
1. Ouvrir le `.dmg` et glisser **Suivi Projets IA** dans le dossier **Applications**.
2. L'application n'est pas signée par Apple : au premier lancement, faire **clic droit sur l'application → Ouvrir**, puis confirmer **Ouvrir**.
   Si macOS refuse encore : Réglages Système → Confidentialité et sécurité → « Ouvrir quand même ».

## Mettre à jour
Installer la nouvelle version par-dessus l'ancienne. Les données ne sont pas dans le dossier d'installation, elles sont conservées.
Au premier démarrage, la base est mise à niveau automatiquement, après une sauvegarde de sécurité dans `backups/`.
Conseil : faire une sauvegarde manuelle (Paramètres → Sauvegardes) avant une mise à jour.

## Désinstaller
- Windows : Paramètres → Applications → Suivi Projets IA → Désinstaller.
- macOS : glisser l'application dans la Corbeille.
Les données restent dans `%APPDATA%\SuiviProjetsIA` (Windows) ou `~/Library/Application Support/SuiviProjetsIA` (macOS).
Pour tout effacer, supprimer ce dossier à la main (et le dossier de stockage choisi, s'il a été déplacé).
