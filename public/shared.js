"use strict";
// Арена: the rules that the page and the server must agree on. The page loads this file as a
// plain script before engine.js; the Worker imports it (src/tournaments.js), and so do the tests.
// Change a limit here and both sides follow.
globalThis.ArenaShared=Object.freeze({
  // The version of the tournament document (engine.js describes it).
  DOC_VERSION:2,
  FORMATS:Object.freeze(['single','double','round','roundFinal','groups']),
  FORMAT_LABELS:Object.freeze({single:'Олимпийская',double:'С «подвалом»',round:'Круговая',roundFinal:'Круговая с финалом',groups:'Групповая + плей-офф'}),
  // The most participants of a format. A round robin of n has n(n-1)/2 matches: with more than 64
  // the table of meetings is unreadable and the stored results outgrow MAX_BODY before the end;
  // double elimination of more than 256 takes too long to replay on a phone.
  MAX_PLAYERS:Object.freeze({single:512,double:256,round:64,roundFinal:64,groups:512}),
  // Places on equal points (engine.js, tiebreakLabels).
  TIEBREAK:Object.freeze(['diff','h2h','for','wins']),
  // How many participants can be seeded (never more than half of them).
  SEEDS:Object.freeze([2,4,8]),
  // A meeting's key: phase letter, group, round and the pair, e.g. «L2.3.4-9» (engine.js, pair()).
  RESULT_KEY:/^[LKDFT]\d{0,6}\.\d{1,4}\.(\d{1,3})-(\d{1,3})$/,
  // The phases each format has, by the first letter of a key (L round robin, K knock-out, T the
  // match for third place, D the brackets of double elimination, F a final), and whether the
  // key names a group (groups 1, 2…; in double elimination 1 is the upper bracket, 2 the lower).
  PHASES:Object.freeze({single:'KT',double:'DF',round:'L',roundFinal:'LF',groups:'LKT'}),
  GROUPED:Object.freeze({L:'groups',D:'double'}),
  // The largest request with a document, in characters of its JSON.
  MAX_BODY:1200000,
  TOO_LARGE:'Турнир слишком большой для сохранения на сервере. Уменьшите число участников или выберите другой формат.',
  // Lengths of the texts in a document.
  TEXT:Object.freeze({name:150,sport:100,referee:150,player:150,court:30}),
  // Points for a win, a draw and a loss: whole numbers from 0 to POINTS_MAX.
  POINTS_MAX:10,
  TOURNAMENT_ID:/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/,
});
