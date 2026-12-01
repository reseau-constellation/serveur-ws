import { execa } from "execa";
import { existsSync } from "fs";
import { join } from "path";

import type { MandataireConstellation } from "@constl/mandataire";
import {
  attendreFichierExiste,
  dossierTempo,
  obtenir,
  rechercher,
} from "@constl/utils-tests";
import { Constellation, version as versionIPA } from "@constl/ipa";
import {
  lancerServeur,
  demanderAccès,
  lancerClient,
  version,
  type MessageBinaire,
  PRÉFIX_MACHINE,
} from "../src/index.js";
import { expect } from "aegir/chai";
import type { Oublier, TraducsTexte } from "@constl/interface";
import type {
  InfoRésultatTexte,
  RésultatRecherche,
} from "@constl/interface/recherche";

// Quand ça plante avec throw new Error('Listener is not ready yet');
// ps -ef | grep "node" | grep -v grep
// kill [-9] <idp>

const FICHIER_SERVEUR = "./dist/src/bin.js";
const faisRien = () => {
  return;
};

const analyserMessage = (message: string): MessageBinaire | undefined => {
  if (!message.startsWith(PRÉFIX_MACHINE)) return;
  return JSON.parse(message.split(PRÉFIX_MACHINE)[1]);
};

type ActionsServeur = {
  suivreRequêtes: (f: (x: string[]) => void) => Promise<Oublier>;
  suivreConnexions: (f: (x: string[]) => void) => Promise<Oublier>;
  approuverRequête: (id: string) => void;
  refuserRequête: (id: string) => void;
  révoquerAccès: (id: string) => void;
};

export type ServeurTest = {
  fermerServeur: () => Promise<void>;
  port: number;
  codeSecret: string;
  actions?: ActionsServeur;
};

type GénérateurServeurTest = (args?: {
  dossier?: string;
}) => Promise<ServeurTest>;

const typesServeurs: () => {
  [clef: string]: GénérateurServeurTest;
} = () => {
  const typesFinaux: {
    [clef: string]: GénérateurServeurTest;
  } = {};
  if (process.env.TYPE_SERVEUR === "proc" || !process.env.TYPE_SERVEUR) {
    typesFinaux["Serveur même fil"] = async ({
      dossier,
    }: {
      dossier?: string;
    } = {}) => {
      let effacer: () => void;

      if (dossier) {
        effacer = faisRien;
      } else {
        ({ dossier, effacer } = await dossierTempo());
      }

      const { fermerServeur, port, codeSecret, actions } = await lancerServeur({
        optsConstellation: {
          options: { mode: "dév" },
          services: { dossier: { dossier } },
        },
      });
      return {
        port,
        codeSecret,
        actions,
        fermerServeur: async () => {
          await fermerServeur();
          try {
            effacer();
          } catch (e) {
            console.error(e);
          }
        },
      };
    };
  }

  if (process.env.TYPE_SERVEUR === "bin" || !process.env.TYPE_SERVEUR) {
    typesFinaux["Serveur ligne de commande"] = async ({
      dossier,
    }: {
      dossier?: string;
    } = {}) => {
      let effacer: () => void;

      if (dossier) {
        effacer = faisRien;
      } else {
        ({ dossier, effacer } = await dossierTempo());
      }

      const { stdout, stdin, stderr, kill } = execa(FICHIER_SERVEUR, [
        "lancer",
        "-m",
        `--dossier=${dossier}`,
        "--mode=dév",
      ]);
      stderr.on("data", (d) => {
        console.warn(d.toString());
      });

      const fermerServeur = () => {
        const promesseFermer = new Promise<void>((résoudre) => {
          stdout?.on("data", (données) => {
            try {
              const lignes = données.toString().split("\n");

              for (const l of lignes) {
                const message = analyserMessage(l);
                if (message && message.type === "NŒUD FERMÉ") {
                  try {
                    effacer();
                  } catch (e) {
                    console.error(e);
                  }
                  résoudre();
                }
              }
            } catch (e) {
              console.log(e);
            }
          });
        });

        stdin.write("\n");
        stdin.end();
        return promesseFermer;
      };

      return new Promise((résoudre) => {
        stdout.on("data", (d) => {
          const données = d.toString();

          const lignes = données.split("\n");

          for (const l of lignes) {
            const message = analyserMessage(l);

            if (message && message.type === "NŒUD PRÊT") {
              résoudre({
                port: message.port,
                codeSecret: message.codeSecret,
                fermerServeur,
              });
            }
          }
        });
      });
    };
  }
  return typesFinaux;
};

if (process.env.TYPE_SERVEUR === "bin") {
  describe("Actions ligne de commande", () => {
    it("obtenir version serveur", async () => {
      const { stdout } = await execa(FICHIER_SERVEUR, ["version"]);
      expect(stdout).to.equal(version);
    });
    it("obtenir version IPA", async () => {
      const { stdout } = await execa(FICHIER_SERVEUR, ["v-constl"]);
      expect(stdout).to.equal(versionIPA);
    });
  });
}

Object.entries(typesServeurs()).forEach(([typeServeur, fGénérerServeur]) =>
  describe(typeServeur, () => {
    describe("Configuration serveur", function () {
      let fermerServeur: () => Promise<void>;
      let dossier: string;
      let effacer: () => void;

      before(async () => {
        ({ dossier, effacer } = await dossierTempo());
        ({ fermerServeur } = await fGénérerServeur({
          dossier,
        }));
      });

      after(async () => {
        await fermerServeur();

        try {
          effacer?.();
        } catch (e) {
          console.error(e);
        }
      });

      it("Dossier compte", async () => {
        await attendreFichierExiste({ fichier: join(dossier, "hélia") });
        expect(existsSync(join(dossier, "hélia"))).to.be.true();
      });
    });

    describe("Fermeture serveur", function () {
      it("fermeture immédiatement après ouverture", async () => {
        const { fermerServeur } = await fGénérerServeur();
        await fermerServeur();
      });
    });

    describe("Fonctionalités serveurs", function () {
      let fermerServeur: () => Promise<void>;
      let port: number;
      let codeSecret: string;
      let actions: ActionsServeur | undefined;

      before(async () => {
        ({ fermerServeur, port, codeSecret, actions } = await fGénérerServeur(
          {},
        ));
      });

      after(async () => {
        if (fermerServeur) {
          await fermerServeur();
        }
      });

      describe("Authentification", () => {
        it("connection sans mot de passe rejetée", async () => {
          // @ts-expect-error On fait exprès d'oublier le mot de passe
          await expect(lancerClient({ port })).to.be.rejectedWith("401");
        });

        it("connection avec mauvais mot de passe rejetée", async () => {
          await expect(
            lancerClient({
              port,
              codeSecret: "Je ne suis pas le mot de passe secret.",
            }),
          ).to.be.rejectedWith("401");
        });

        describe("demandes mot de passe", function () {
          let demande: Promise<{
            codeSecret: string;
          }>;
          let codeSecretUnique: string;
          let actionsServeur: ActionsServeur;

          const fsOublier: (() => void)[] = [];

          before(function () {
            if (!actions) {
              if (typeServeur.includes("ligne de commande")) this.skip();
              else
                throw new Error(
                  "Service d'actions serveur indisponible sur " + typeServeur,
                );
            }
            actionsServeur = actions;
          });
          after(() => {
            fsOublier.map((f) => f());
          });

          it("Suivi demandes de mot de passe", async () => {
            demande = demanderAccès({ port, monId: "Patte blanche" });
            const requêtes = await obtenir(({ siPasVide }) =>
              actionsServeur.suivreRequêtes(siPasVide()),
            );
            expect(requêtes).to.include("Patte blanche");

            // Aucune connexion active pour l'instant
            const connexions = await obtenir(({ siDéfini }) =>
              actionsServeur.suivreConnexions(siDéfini()),
            );
            expect(connexions).to.be.empty();
          });

          it("Rejet demande de mot de passe", async () => {
            actionsServeur.refuserRequête("Patte blanche");
            await expect(demande).to.be.rejected();
            const requêtes = await obtenir<string[]>(({ si }) =>
              actionsServeur.suivreRequêtes(
                si((x) => !!x && !x.includes("Patte blanche")),
              ),
            );

            expect(requêtes).to.be.empty();
          });

          it("Acceptation demande mot de passe", async () => {
            const nouvelleDemande = demanderAccès({
              port,
              monId: "S'il te plaît...",
            });
            await obtenir<string[]>(({ si }) =>
              actionsServeur.suivreRequêtes(
                si((x) => !!x?.includes("S'il te plaît...")),
              ),
            );

            actionsServeur.approuverRequête("S'il te plaît...");

            ({ codeSecret: codeSecretUnique } = await nouvelleDemande);

            const requêtes = await obtenir<string[]>(({ si }) =>
              actionsServeur.suivreRequêtes(
                si((x) => !!x && !x.includes("S'il te plaît...")),
              ),
            );
            expect(requêtes).to.be.empty();

            const { fermerClient } = await lancerClient({
              port,
              codeSecret: codeSecretUnique,
            });
            fsOublier.push(fermerClient);
          });

          it("Connexion détectée", async () => {
            const connexions = await obtenir<string[]>(({ siPasVide }) =>
              actionsServeur.suivreConnexions(siPasVide()),
            );
            expect(connexions).to.contain("S'il te plaît...");
          });

          it("Mot de passe unique non réutilisable", async () => {
            await expect(
              lancerClient({ port, codeSecret: codeSecretUnique }),
            ).to.be.rejectedWith("401");
          });
        });
      });

      describe("Fonctionalités base serveur", () => {
        let fermerClient: () => void;
        let monClient: MandataireConstellation<Constellation>;

        before(async () => {
          ({ client: monClient, fermerClient } = await lancerClient({
            port,
            codeSecret,
          }));
        });

        after(async () => {
          if (fermerClient) fermerClient();
        });

        it("action", async () => {
          const idDispositif = await monClient.compte.obtIdDispositif();

          expect(typeof idDispositif).to.equal("string");
          expect(idDispositif.length).to.be.greaterThan(0);
        });

        it("suivre", async () => {
          const noms = await obtenir<TraducsTexte>(({ siDéfini }) =>
            monClient.profil.suivreNoms({
              f: siDéfini(),
            }),
          );

          expect(noms).to.be.empty();

          await monClient.profil.sauvegarderNom({
            langue: "fr",
            nom: "Julien Jean Malard-Adam",
          });
          const nomsAprèsAjout = await obtenir<TraducsTexte>(({ siPasVide }) =>
            monClient.profil.suivreNoms({
              f: siPasVide(),
            }),
          );
          expect(nomsAprèsAjout).to.deep.equal({
            fr: "Julien Jean Malard-Adam",
          });
        });

        it("rechercher", async () => {
          const recherche = await rechercher<
            RésultatRecherche<InfoRésultatTexte>[]
          >(({ f }) =>
            monClient.motsClefs.recherche.selonNom({
              nomMotClef: "Météo Montréal",
              n: 1,
              f,
            }),
          );
          return;
          // Eléments détectés
          const idMotClef1 = await monClient.motsClefs.créerMotClef();
          await monClient.motsClefs.sauvegarderNoms({
            idMotClef: idMotClef1,
            noms: { fr: "Météo à Montréal" },
          });

          const idMotClef2 = await monClient.motsClefs.créerMotClef();
          await monClient.motsClefs.sauvegarderNoms({
            idMotClef: idMotClef2,
            noms: { fr: "Météo Montréal" },
          });

          const val = await recherche.si(
            (x) => !!x && x.length > 0 && x[0].id === idMotClef2,
          );
          expect(val.map((r) => r.id)).to.have.members([idMotClef2]);

          // Augmenter N résultats désirés
          await recherche.n(2);
          const val2 = await recherche.siAuMoins(2);
          expect(val2.map((r) => r.id)).to.have.members([
            idMotClef1,
            idMotClef2,
          ]);

          // Diminuer N
          await recherche.n(1);
          const val3 = await recherche.siPasPlusQue(1);
          expect(val3.map((r) => r.id)).to.have.members([idMotClef2]);
        });

        it("erreur fonction suivi inexistante", async () => {
          await expect(
            // @ts-expect-error On fait exprès
            monClient.jeNeSuisPasUneFonction({ f: faisRien }),
          ).to.be.rejected();
        });

        it("erreur action inexistante", async () => {
          await expect(
            // @ts-expect-error On fait exprès
            monClient.jeNeSuisPasUnAtribut.ouUneFonction(),
          ).to.be.rejected();
        });
      });

      describe("Multiples clients", function () {
        let client1: MandataireConstellation<Constellation>;
        let client2: MandataireConstellation<Constellation>;

        let fermerClient1: () => void;
        let fermerClient2: () => void;

        before(async () => {
          ({ client: client1, fermerClient: fermerClient1 } =
            await lancerClient({ port, codeSecret }));
          ({ client: client2, fermerClient: fermerClient2 } =
            await lancerClient({ port, codeSecret }));
        });

        after(async () => {
          if (fermerClient1) fermerClient1();
          if (fermerClient2) fermerClient2();
        });

        it("action", async () => {
          const [idDispositif1, idDispositif2] = await Promise.all([
            client1.compte.obtIdDispositif(),
            client2.compte.obtIdDispositif(),
          ]);
          expect(typeof idDispositif1).to.equal("string");
          expect(idDispositif1.length).to.be.greaterThan(0);

          expect(idDispositif1).to.equal(idDispositif2);
        });

        it("suivre", async () => {
          const pCourriel1 = obtenir<string | null | undefined>(
            ({ siPasNul }) =>
              client1.profil.suivreCourriel({
                f: siPasNul(),
              }),
          );
          const pCourriel2 = obtenir<string | null | undefined>(
            ({ siPasNul }) =>
              client2.profil.suivreCourriel({
                f: siPasNul(),
              }),
          );

          await client1.profil.sauvegarderCourriel({
            courriel: "julien.malard@mail.mcgill.ca",
          });

          const courriel1 = await pCourriel1;
          const courriel2 = await pCourriel2;
          expect(courriel1).to.equal("julien.malard@mail.mcgill.ca");
          expect(courriel2).to.equal("julien.malard@mail.mcgill.ca");
        });

        it("rechercher", async () => {
          // Eléments détectés
          const rechercheSurClient1 = await rechercher<
            RésultatRecherche<InfoRésultatTexte>[]
          >(({ f }) =>
            client1.variables.recherche.selonNom({
              nomVariable: "Précipitation",
              n: 1,
              f,
            }),
          );

          const rechercheSurClient2 = await rechercher<
            RésultatRecherche<InfoRésultatTexte>[]
          >(({ f }) =>
            client2.variables.recherche.selonNom({
              nomVariable: "Précipitation",
              n: 1,
              f,
            }),
          );

          const idVariable1 = await client1.variables.créerVariable({
            catégorie: "numérique",
          });
          await client1.variables.sauvegarderNoms({
            idVariable: idVariable1,
            noms: { es: "Precipitación" },
          });

          const idVariable2 = await client1.variables.créerVariable({
            catégorie: "numérique",
          });
          await client1.variables.sauvegarderNoms({
            idVariable: idVariable2,
            noms: { fr: "Précipitation" },
          });

          const val1 = await rechercheSurClient1.si(
            (x) => !!x && x.length > 0 && x[0].id === idVariable2,
          );
          expect(val1.length).to.equal(1);
          expect(val1.map((r) => r.id)).to.have.members([idVariable2]);
          const val2 = await rechercheSurClient2.siDéfini();
          expect(val2.length).to.equal(1);

          // Augmenter N résultats désirés
          await rechercheSurClient1.n(2);
          const val3 = await rechercheSurClient1.siAuMoins(2);
          expect(val3.map((r) => r.id)).to.have.members([
            idVariable1,
            idVariable2,
          ]);
          const val4 = await rechercheSurClient2.siDéfini();
          expect(val4.length).to.equal(1); // Client 2 n'a pas demandé de changement

          await rechercheSurClient2.n(2);
          const val5 = await rechercheSurClient2.siAuMoins(2);
          expect(val5.length).to.equal(2);

          // Diminuer N
          await rechercheSurClient1.n(1);
          const val6 = await rechercheSurClient1.siPasPlusQue(1);
          expect(val6.map((r) => r.id)).to.have.members([idVariable2]);
          const val7 = await rechercheSurClient2.siDéfini();
          expect(val7.length).to.equal(2); // Toujours 2 résultats ici
        });

        it("erreur action", async () => {
          await expect(
            // @ts-expect-error On fait exprès
            client1.jeNeSuisPasUneFonction(),
          ).to.be.rejected();

          await expect(
            // @ts-expect-error On fait exprès
            client2.jeNeSuisPasUnAtribut.ouUneFonction(),
          ).to.be.rejected();
        });

        it("erreur suivi", async () => {
          await expect(
            // @ts-expect-error On fait exprès
            client1.jeNeSuisPasUneFonction({ f: faisRien }),
          ).to.be.rejected();

          await expect(
            // @ts-expect-error On fait exprès
            client2.jeNeSuisPasUnAtribut.ouUneFonction({ f: faisRien }),
          ).to.be.rejected();
        });
      });
    });
  }),
);
