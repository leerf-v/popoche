// Connecteur fictif (tests) : export CSV du compte courant de « Banque Alpha ».
// Un vrai connecteur vit dans le dossier de données, jamais dans le dépôt (D84).
type Readers = {
  csv(file: Uint8Array): string[][];
  table(rows: string[][]): Record<string, string>[];
};

export default {
  source: 'banque-alpha',
  cadence_days: 30,
  accepts: (name: string) => name.endsWith('.csv'),
  parse: (file: Uint8Array, _name: string, read: Readers) => ({
    institutions: [{ external_id: 'alpha', name: 'Banque Alpha', type: 'banque' }],
    accounts: [
      {
        external_id: 'courant',
        institution_external_id: 'alpha',
        name: 'Compte courant Alpha',
        envelope: 'courant',
        role: 'courant',
        currency: 'EUR',
      },
    ],
    transactions: read.table(read.csv(file)).map((r) => ({
      external_id: r.reference,
      account_external_id: 'courant',
      date: r.date,
      type: r.montant!.startsWith('-') ? 'depense' : 'revenu',
      amount: r.montant!.replace(',', '.'),
      category: r.categorie,
      label: r.libelle,
    })),
  }),
};
