// Demo data for local development. Credentials here are test values only (also listed in README.md).
import { db } from './db.ts';
import { hashPassword } from './auth.ts';

export const DEMO_STAFF = { email: 'staff@lacehouse.test', name: 'Lacehouse Support', password: 'lacehouse-demo-staff' };

export function seed() {
  const count = (db.prepare('SELECT COUNT(*) AS n FROM staff_users').get() as { n: number }).n;
  if (count === 0) {
    db.prepare('INSERT INTO staff_users (email, name, password_hash) VALUES (?, ?, ?)').run(
      DEMO_STAFF.email, DEMO_STAFF.name, hashPassword(DEMO_STAFF.password),
    );
    console.log('[seed] demo staff account created (see README.md)');
  }
}
