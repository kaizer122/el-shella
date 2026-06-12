# Déploiement — Oracle Cloud Always-Free ARM VM

## Prérequis (une fois)

```bash
# Node 22 (NodeSource) — PAS Bun (Baileys y est instable, HANDOVER §6)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs build-essential python3   # build-essential pour better-sqlite3
```

## Installation

```bash
cd ~ && git clone <repo> el-chella && cd el-chella
npm install
cp .env.example .env          # ajuster si besoin (TZ_DEFAULT, LOG_LEVEL…)
```

## Premier lien WhatsApp (QR)

Le bot se lie au compte WhatsApp comme appareil compagnon. **Premier lancement à la main**
pour scanner le QR :

```bash
npm start
# WhatsApp > Appareils connectés > Connecter un appareil → scanner le QR
# Ctrl-C une fois "connected to WhatsApp" affiché
```

L'état d'authentification est persisté dans `./auth/` → plus de QR aux redémarrages.
**Ne jamais commiter ni supprimer `auth/`** (sinon re-scan).

## Service systemd

```bash
sudo cp deploy/el-shella.service /etc/systemd/system/
# vérifier User= et WorkingDirectory= dans le fichier
sudo systemctl daemon-reload
sudo systemctl enable --now el-shella
journalctl -u el-shella -f        # suivre les logs
```

## Notes d'exploitation

- **Risque ToS/ban** : volume faible obligatoire. Le bot s'arrête volontairement (exit 1)
  sur les codes 401/403/405/440/500 — ne pas le relancer en boucle si ça arrive ;
  regarder les logs d'abord.
- **Sauvegarde** : `el-shella.db` (état) et `auth/` (session WhatsApp) suffisent.
- **Mise à jour** : `git pull && npm install && sudo systemctl restart el-shella`.
