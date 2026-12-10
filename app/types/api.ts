// Shapes of the Express API answers the player app reads.
export type { AccountView } from '@shared/accounts';

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'USER';
}

export interface PublicTeam {
  code: string;
  name: string;
}
