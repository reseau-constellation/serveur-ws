import type { Oublier } from "@constl/interface";

export type ActionsServeur = {
  suivreRequêtes: (f: (x: string[]) => void) => Promise<Oublier>;
  suivreConnexions: (f: (x: string[]) => void) => Promise<Oublier>;
  approuverRequête: (id: string) => void;
  refuserRequête: (id: string) => void;
  révoquerAccès: (id: string) => void;
};
export type ServeurWs = {
  fermerServeur: () => Promise<void>;
  port: number;
  codeSecret: string;
  actions?: ActionsServeur;
};
