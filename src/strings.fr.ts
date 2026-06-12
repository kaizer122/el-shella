// Toutes les chaînes visibles par les utilisateurs — en français, tutoiement (SPEC §9b).
// ⚠️ Brouillon rédigé par le bot : à relire par un natif (surtout la darija).
// Les mentions WhatsApp sont injectées par l'appelant via `@xxx` + le tableau `mentions`.

import { CONFIG } from './config.js'

const QUORUM = CONFIG.quorum

export const STR = {
  // ── Rally ────────────────────────────────────────────────────────────────
  rallyCreated: (time: string, venue: string | null, online: boolean) =>
    `🎲 *Catan${online ? ' en ligne' : ''}* ${time}${venue ? ` @ ${venue}` : ''}\n` +
    `Réagis ✅ si t'es chaud, ❌ sinon.` +
    `\n\nIl nous faut au moins ${QUORUM} joueurs !` +
    (online ? '\n🌐 Le lien colonist.io arrive quand la partie est confirmée.' : ''),

  rallyTally: (count: number, names: string[]) =>
    count === 0
      ? `📊 Pour l'instant : 0/${QUORUM} ✅`
      : `📊 Pour l'instant : ${count}/${QUORUM} ✅ — ${names.join(', ')}`,

  rallyLocked: (
    time: string,
    venue: string | null,
    mentionTags: string[],
    lobbyUrl: string | null,
  ) =>
    `🔒 *C'est confirmé !* Catan ${time}${venue ? ` @ ${venue}` : ''}\n` +
    `Joueurs : ${mentionTags.join(' ')}` +
    (lobbyUrl ? `\n🌐 Salon : ${lobbyUrl}\n(le premier qui clique ouvre la salle)` : ''),

  rallyDead: (time: string, count: number) =>
    `😔 Pas assez de joueurs pour ${time} (${count}/${QUORUM} ✅). ` +
    `Partie annulée — retente plus tard ou lance un sondage : *!catan sondage*`,

  rallyNudge: (time: string, missing: number, mentionTags: string[], deadline: string) =>
    `⏰ Il manque ${missing} joueur${missing > 1 ? 's' : ''} pour Catan ${time} !\n` +
    (mentionTags.length
      ? `${mentionTags.join(' ')} — réagissez ✅ avant ${deadline} ⏳`
      : `Réagissez ✅ avant ${deadline} si vous changez d'avis ⏳`),

  pregame: (time: string, venue: string | null, mentionTags: string[], lobbyUrl: string | null) =>
    `🎲 *C'est dans 10 minutes !* Catan ${time}${venue ? ` @ ${venue}` : ''}\n` +
    `${mentionTags.join(' ')}` +
    (lobbyUrl ? `\n🌐 Salon : ${lobbyUrl}\n(le premier qui clique ouvre la salle)` : ''),

  // ── Sondage ──────────────────────────────────────────────────────────────
  pollTitle: "🎲 Catan — quand est-ce qu'on joue ? (coche TOUS les créneaux qui te vont)",

  pollCreated: (deadline: string, online: boolean) =>
    `🗳️ Sondage lancé${online ? ' (partie en ligne)' : ''} ! ` +
    `Votez avant ${deadline} — je confirme le meilleur créneau dès ${QUORUM} joueurs.`,

  pollWinner: (slot: string, count: number, mentionTags: string[], lobbyUrl: string | null) =>
    `🏆 Créneau retenu : *${slot}* avec ${count} joueur${count > 1 ? 's' : ''} !\n` +
    `${mentionTags.join(' ')}` +
    (lobbyUrl ? `\n🌐 Salon : ${lobbyUrl}\n(le premier qui clique ouvre la salle)` : ''),

  pollNoQuorum: (bestSlot: string | null, bestCount: number) =>
    bestSlot
      ? `😕 Aucun créneau n'atteint ${QUORUM} joueurs. Le meilleur : ${bestSlot} (${bestCount} ✅). ` +
        `Pas de partie confirmée — relancez quand vous voulez !`
      : `😕 Personne n'a voté… Pas de partie cette fois. Relancez quand vous voulez !`,

  // ── Reprogrammation ──────────────────────────────────────────────────────
  rescheduleOffer: (proposedTime: string) =>
    `👀 Tu proposes ${proposedTime} ? Pour reprogrammer la session en cours :\n` +
    `*!catan changer ${proposedTime}*\n(ça remet les votes à zéro)`,

  rescheduled: (time: string, mentionTags: string[]) =>
    `🔄 Nouvelle heure proposée : *${time}*. Les votes sont réinitialisés.` +
    (mentionTags.length ? `\n${mentionTags.join(' ')} — re-réagissez ✅ pour confirmer !` : ''),

  suggestPoll: () =>
    `🤯 Déjà 3 reprogrammations… Un sondage serait peut-être plus simple :\n*!catan sondage*`,

  // ── Concurrence / annulation ─────────────────────────────────────────────
  replaced: (oldDesc: string) =>
    `⚠️ Nouvelle session lancée — elle remplace ${oldDesc}. Les votes précédents sont annulés.`,

  cancelled: () => `🗑️ Session annulée. À la prochaine !`,
  nothingToCancel: () => `Rien à annuler — aucune session active.`,

  // ── Fuseau ───────────────────────────────────────────────────────────────
  tzSet: (zone: string) => `🌍 Ton fuseau horaire est réglé sur *${zone}*.`,
  tzInvalid: (zone: string) => `Fuseau inconnu : "${zone}". Exemple : *!catan fuseau Africa/Tunis*`,

  // ── Erreurs de saisie ────────────────────────────────────────────────────
  badTime: () =>
    `J'ai pas compris l'heure 😅 Essaie :\n` +
    `*!catan ce soir 20h* · *!catan demain 19h30* · *!catan samedi 15h* · *!catan m3a 8*`,

  badSlot: (token: string) =>
    `Créneau illisible : "${token}" 😅 Format : *mar20h*, *mer21h30*, *sam15h* (ou juste *20h*).`,

  pastTime: () => `Cette heure est déjà passée ⏰ Propose un créneau dans le futur !`,

  changerNoSession: () =>
    `Aucune session à reprogrammer. Lance d'abord une partie : *!catan ce soir 20h*`,

  changerOnPoll: () =>
    `Un sondage ne se reprogramme pas — les créneaux sont déjà dans le vote. ` +
    `Pour repartir : *!catan annuler* puis *!catan sondage <créneaux>*`,

  tooManySlots: (max: number) => `Trop de créneaux ! Maximum ${max} (limite WhatsApp).`,

  singleSlotPoll: (example: string) =>
    `Un sondage à un seul créneau n'a pas de sens — lance plutôt directement : *!catan ${example}*`,

  pollSendFailed: () =>
    `😵 Le sondage n'a pas pu partir (souci WhatsApp). Réessaie : *!catan sondage*`,

  // ── Aide ─────────────────────────────────────────────────────────────────
  help: () =>
    `🎲 *El-Shella — commandes*\n\n` +
    `*!catan <heure> [@lieu]* — partie locale (ex: !catan ce soir 20h @chez Sami ; sans @lieu : ${CONFIG.defaultVenue})\n` +
    `*!catan enligne <heure>* — partie en ligne (lien colonist.io)\n` +
    `*!catan sondage [créneaux…]* — sondage multi-créneaux (ex: !catan sondage mar20h mer21h)\n` +
    `*!catan enligne sondage [créneaux…]* — sondage pour une partie en ligne\n` +
    `*!catan changer <heure>* — reprogrammer (remet les votes à zéro)\n` +
    `*!catan annuler* — annuler la session active\n` +
    `*!catan fuseau <zone>* — régler ton fuseau (ex: Africa/Tunis)\n` +
    `*!catan aide* — ce message\n\n` +
    `Heures : français (ce soir 20h, demain 19h30, samedi 15h), darija (lyoum 20h, ghodwa m3a 8) ou 20h30. ` +
    `On confirme dès ${QUORUM} joueurs ✅`,
}

/** Description courte d'une session pour l'annonce de remplacement. */
export const sessionDesc = (mode: 'rally' | 'poll', time: string | null): string =>
  mode === 'poll' ? 'le sondage en cours' : `la proposition${time ? ` pour ${time}` : ''} en cours`
