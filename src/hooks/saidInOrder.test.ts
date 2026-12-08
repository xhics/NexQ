import { describe, expect, it } from "vitest";
import { clauses, covered, saidInOrder } from "./useSaidSinceAnswer";
import { contentWords } from "../stores/storyStore";

it("counts a word said with another ending", () => {
  const said = contentWords("je privilégie des déploiements progressifs et une conception résiliente");
  expect(covered("Je privilégie le déploiement progressif.", said)).toBe(true);
  expect(covered("La résilience des systèmes critiques.", said)).toBe(false);
});

it("marks what comes before the last part you said, said in your own words or not", () => {
  const answer = "J'ai d'abord isolé la panne dans les logs. Ensuite on a coupé le flux temporairement. Enfin j'ai renforcé la reprise sur erreur.";
  // Said the first in other words, then the second as written.
  const isSaid = saidInOrder(answer, contentWords("alors j'ai cherché où ça cassait, ensuite on a coupé le flux temporairement"));
  expect(isSaid("J'ai d'abord isolé la panne dans les logs.")).toBe(true);
  expect(isSaid("Ensuite on a coupé le flux temporairement.")).toBe(true);
  expect(isSaid("Enfin j'ai renforcé la reprise sur erreur.")).toBe(false);
});

it("cuts at commas, not inside a number", () => {
  expect(clauses("J'ai migré la CI, réduit le build de 3,5 min, puis automatisé les tests.")).toEqual([
    "J'ai migré la CI, ",
    "réduit le build de 3,5 min, ",
    "puis automatisé les tests.",
  ]);
});

it("marks the answer up to the comma you reached, not the whole sentence", () => {
  const answer = "J'ai isolé la panne dans les journaux applicatifs, coupé le flux Kafka temporairement, puis renforcé la reprise sur erreur.";
  const isSaid = saidInOrder(answer, contentWords("j'ai isolé la panne dans les journaux applicatifs"));
  expect(isSaid("J'ai isolé la panne dans les journaux applicatifs, ")).toBe(true);
  expect(isSaid("coupé le flux Kafka temporairement, ")).toBe(false);
});

describe("where you are in the answer, from what you said", async () => {
  const { plainWordList, readPosition } = await import("./useSaidSinceAnswer");
  const answer = plainWordList(
    "Chez la Banque Nationale, sur l’écosystème de 17 microservices, j’ai dû mettre un cadre commun sans bloquer les équipes. " +
    "Le besoin était d’éviter que chaque service invente ses propres contrats, ses propres patterns de déploiement et ses propres règles d’intégration. " +
    "J’ai proposé des standards légers sur les API REST, Kafka, Kubernetes, Helm et Istio, avec des ADR pour cadrer les exceptions.",
  );
  const at = (spoken: string) => readPosition(answer, plainWordList(spoken));

  it("follows what you read, through \"euh\", repeats and transcription errors", () => {
    // As transcribed in a real session: "dix sept mille services", repeats, words left out.
    const spoken = "Oui, alors je vais le sélectionner sur l'écosystème, sur l'écosystème de dix sept mille services. pu mettre en place un cadre commun. sont bloqués des équipes. d'éviter que chaque service invente ses propres contrats";
    const pos = at(spoken);
    expect(answer[pos]).toBe("contrats");
  });

  it("doesn't run ahead when you say more words than the text has", () => {
    const pos = at("euh donc en fait euh voilà, je je je dirais que bon, chez la banque nationale euh");
    expect(answer[pos]).toBe("nationale");
  });

  it("doesn't jump to a word that comes back further on, unless the next word you say follows it", () => {
    // "propres" comes back three times: saying it alone doesn't jump to the last one.
    const pos = at("chez la banque nationale propres");
    expect(pos).toBe(answer.indexOf("nationale"));
  });

  it("catches up when you skip a part", () => {
    const pos = at("chez la banque nationale ... j'ai proposé des standards légers sur les API REST, Kafka");
    expect(answer[pos]).toBe("kafka");
  });
});
