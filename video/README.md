# Vidéo de présentation — Netlab Academy

Cette vidéo présente le simulateur d'ateliers réseau **Netlab Academy** (CCNA 200-301) :
mode jeu, câblage, console Cisco IOS, laboratoires, missions, services réseau et
fonctionnement local.

- **Fichier final** : `netlab-academy-presentation.mp4`
- **Format** : 1920 × 1080, 30 i/s, H.264 + AAC, narration française.
- **Durée** : environ 1 min 53 s.

## Contenu

| Scène | Sujet |
|---|---|
| 1 | Titre et positionnement |
| 2 | La salle de simulation et le câblage |
| 3 | La console Cisco IOS |
| 4 | Les onze laboratoires CCNA |
| 5 | Missions, indices et progression |
| 6 | DHCP, DNS, NAT, ACL, SSH, API REST |
| 7 | Application locale (Electron / navigateur) |
| 8 | Écran final |

Les captures proviennent de l'application réelle, pilotée dans Chrome via
puppeteer-core (dossier `captures/`). Les visuels sont ensuite animés avec Pillow.

## Régénérer la vidéo

Prérequis : Python 3, Node.js, Google Chrome, et la voix française
« Microsoft Hortense » installée sur Windows.

```sh
# 1. Dépendances Python
python -m pip install pillow numpy imageio-ffmpeg

# 2. Construire et servir l'application
npm run build
python -m http.server 4173 --directory dist

# 3. Capturer l'application (dans un autre terminal)
cd video/scripts
npm init -y
npm install puppeteer-core@24
node capture-app.mjs ../captures
node capture-extra.mjs ../captures

# 4. Générer la narration (voix Hortense)
#    audio/tts.ps1 régénère les huit fichiers voice-XX.wav à partir des textes
#    de audio/segments.json (le script contient les segments et le débit).
powershell -NoProfile -ExecutionPolicy Bypass -File audio/tts.ps1

# 5. Rendre la vidéo
python build_video.py --video
```

Le script `build_video.py` assemble :

- des fonds animés, cartes, dégradés et transitions (Pillow) ;
- les captures réelles recadrées avec un léger zoom (effet Ken Burns) ;
- la narration placée selon la durée réelle de chaque segment ;
- une musique d'ambiance synthétisée avec numpy, avec ducking sous la voix ;
- l'encodage H.264/AAC via le binaire ffmpeg fourni par `imageio-ffmpeg`.

Pour contrôler la mise en page sans encoder toute la vidéo :

```sh
python build_video.py --stills
```

Les images de contrôle sont écrites dans `stills/`.

## Fichiers

- `build_video.py` — générateur complet (visuels, audio, encodage).
- `captures/` — captures 3200 × 1800 de l'application réelle.
- `audio/` — narration WAV par scène, script de synthèse et mix final.
- `scripts/` — scripts puppeteer-core de capture.
- `stills/` — images de contrôle (générées).
- `netlab-academy-presentation.mp4` — vidéo finale.

Les dossiers `captures/`, `stills/`, `audio/`, `check/` et les fichiers `.mp4` sont
désormais ignorés par Git pour les prochains ajouts. Les fichiers déjà versionnés
par l'auto-sync GitHub restent dans le dépôt tant qu'ils ne sont pas retirés de
l'index (`git rm --cached`).
