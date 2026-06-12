# El-Shella 🎲

Bot WhatsApp qui organise les parties de Catan d'El-Shella — en local ou en ligne
(colonist.io). Spec complète : [`SPEC.md`](SPEC.md).

```
!catan ce soir 20h @chez Sami     → rallye local : réagis ✅/❌, confirmé à 4 joueurs
!catan enligne m3a 8              → rallye en ligne + lien colonist.io
!catan sondage mar20h mer21h      → sondage natif multi-créneaux
!catan aide                       → toutes les commandes
```

## Dev

```bash
npm install
npm test              # tests unitaires du moteur (node:test)
npm run typecheck     # tsc --noEmit
npm run lint          # biome
npm start             # lance le bot (QR au premier lancement)
npm run spike:reactions   # test de lecture des réactions (HANDOVER étape 4)
```

- **Runtime : Node 22** (pas Bun — Baileys y est instable).
- Architecture : moteur pur testé (`src/engine/`, `src/commands/`, `src/db/`) +
  adaptateur Baileys fin vérifié manuellement (`src/whatsapp/`).
- Tout le texte utilisateur est dans [`src/strings.fr.ts`](src/strings.fr.ts).
- Le décryptage des votes de sondage (LID bug #2342) est documenté dans
  `SPEC.md` Appendice A ; implémentation : `src/whatsapp/polls.ts`.
  Le spike d'origine est conservé dans `spike/`.

## Déploiement

Voir [`deploy/DEPLOY.md`](deploy/DEPLOY.md) (VM Oracle + systemd).
