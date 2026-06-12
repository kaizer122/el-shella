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

## Tests en conditions réelles (besoin du téléphone)

Le moteur est couvert par les tests unitaires ; la couche Baileys se vérifie à la main,
dans l'ordre suivant (HANDOVER étapes 3-4) :

1. **Connexion** — `npm start`, scanner le QR (WhatsApp → Appareils connectés →
   Connecter un appareil). Attendre `connected to WhatsApp` dans les logs.
   L'état est persisté dans `auth/` → plus de QR ensuite.
2. **Lecture des réactions** (le seul mécanisme non prouvé) — `npm run spike:reactions`,
   envoyer `!reacttest` dans n'importe quelle discussion, puis sur le message du bot :
   réagir ✅, puis ❌, puis retirer la réaction. Chaque action doit logger une ligne
   `🎯 REACTION` avec le bon auteur et le bon emoji (retrait = `(removed)`).
   ⚠️ Si une ligne `reactionMessage arrived via upsert` apparaît, le routeur doit être
   ajusté — le signaler avant de continuer.
3. **Smoke test solo** — dans la discussion avec soi-même (« Message yourself ») :
   `!catan ce soir 20h` doit déclencher l'annonce (compteur 1/4 : le créateur compte).
   Réagir ❌ doit faire passer le compteur à 0/4 (édition du message), ✅ le remonte
   à 1/4. `!catan aide` / `!catan annuler` doivent répondre. (Le verrouillage à 4 et
   le nudge nécessitent un vrai groupe — une seule réaction par personne.)
4. **Rallye complet** dans un groupe de test — `!catan ce soir 20h @chez Sami` :
   l'annonce part, le compteur se met à jour à chaque ✅/❌ (le créateur compte déjà
   pour 1), verrouillage à 4 ✅ avec mentions, rappel à −10 min. Tester aussi
   `!catan changer 21h` (votes remis à zéro, re-✅ sur le NOUVEAU message) et
   `!catan annuler`.
5. **Sondage complet** — `!catan enligne sondage` (ou avec créneaux : `mar20h mer21h`) :
   le sondage natif part, chaque vote tapé apparaît dans les logs (`poll vote`),
   à l'échéance le gagnant est annoncé avec le lien colonist.io, rappel à −10 min.
   Vérifier qu'un vote décoché est bien retiré.
6. **Relecture du français** — tout le texte est un brouillon dans
   [`src/strings.fr.ts`](src/strings.fr.ts) ; la darija surtout (`m3a 12` = minuit ?)
   est à valider par un natif.

Quand tout passe : merger `v1` → `main` et déployer.

## Déploiement

Voir [`deploy/DEPLOY.md`](deploy/DEPLOY.md) (VM Oracle + systemd).
